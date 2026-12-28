import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { ACCOUNTS, EXPENSES, POCKETS } from '../engine/ledger.js';
import { format, sum } from '../engine/money.js';
import { bestSellers, byDay, counts, daysBack, owned, profit, sellThrough, sleeping } from '../engine/reports.js';
import { balance, openDay } from '../engine/state.js';
import { clock, cx, dayName, Empty, Ks, Money, NOTES, Photo, Pick, Select, Sheet, Text } from './parts.js';
import { useShop } from './store.js';

const VIEWS = [['today', 'Today'], ['profit', 'Profit'], ['own', 'What we own'], ['best', 'What sells']];
// Profit, the bank and what the shop is worth are for the owner alone.
const NEEDS = { profit: 'profit', own: 'profit', best: 'reports' };

export function Books() {
  const { allowed } = useShop();
  const [view, setView] = useState('today');
  const views = VIEWS.filter(([id]) => !NEEDS[id] || allowed(NEEDS[id]));
  const shown = views.some(([id]) => id === view) ? view : 'today';
  const View = { today: Today, profit: Profit, own: Own, best: Best }[shown];
  return html`<div class="page">
    <header class="page-top"><h1>Money</h1>
      ${allowed('reports') && html`<${Pick} label="Money" value=${shown} onPick=${setView} options=${views} />`}</header>
    <${View} />
  </div>`;
}

function Today() {
  const { shop, act, allowed } = useShop();
  const [sheet, setSheet] = useState(null);
  const day = openDay(shop);
  const period = daysBack(1);
  const seen = allowed('reports');
  const isOwner = allowed('profit');
  const ownersOnly = ['transfer', 'checkPocket', 'start'];
  const now = profit(shop, period);
  const { sales, average, pieces } = counts(shop, period);
  const [limit, setLimit] = useState(40);
  const moves = shop.journal.filter((j) => j.at >= period.from && (isOwner || !ownersOnly.includes(j.type))).reverse();
  return html`
    ${!day && html`<div class="notice"><p>The day is closed. Open it to start selling.</p>
      <button class="main" onClick=${() => act(rules.open)}>Open the day</button></div>`}
    ${seen && html`<p class="figure"><${Ks} of=${now.sales} /></p>
      <p class="quiet">sold today, after returns${shop.settings.tax > 0 && ' and without tax'}.
        ${isOwner && html` <b><${Ks} of=${now.gross} /></b> of it is profit before rent and wages.`}</p>`}
    <div class="facts"><p><b>${sales}</b> sales</p><p><b>${pieces}</b> pieces</p>
      ${seen && html`<p><b><${Ks} of=${average} /></b> each on average</p>`}</div>
    ${seen && html`<dl class="places">
      <div><dt>In the drawer</dt><dd><${Ks} of=${balance(shop, 'cash')} /></dd></div>
      ${isOwner && html`<div><dt>Wallets, card and bank</dt><dd><${Ks} of=${sum(['kbz', 'wave', 'card', 'bank'], (id) => balance(shop, id))} /></dd></div>`}
      <div><dt>To pay suppliers</dt><dd><${Ks} of=${-balance(shop, 'suppliers')} /></dd></div>
      <div><dt>Deposits we hold</dt><dd><${Ks} of=${-balance(shop, 'deposits')} /></dd></div>
    </dl>`}
    <div class="tools">
      ${day && html`<button class="main" onClick=${() => setSheet('close')}>Close the day</button>`}
      ${allowed('expense') && html`<button class="second" onClick=${() => setSheet('expense')}>Add a cost</button>`}
      ${allowed('money') && html`<button class="second" onClick=${() => setSheet('transfer')}>Move money</button>`}
      ${allowed('money') && html`<button class="second" onClick=${() => setSheet('check')}>Check a wallet</button>`}
    </div>
    ${seen && html`<h3>Today’s money book</h3>
      <ul class="list">${moves.slice(0, limit).map((m) => html`<${Movement} key=${m.id} move=${m} />`)}</ul>
      ${moves.length > limit && html`<button class="second" onClick=${() => setLimit(limit + 100)}>Show earlier</button>`}
      ${!moves.length && html`<p class="quiet">Nothing yet today.</p>`}`}
    ${sheet === 'close' && html`<${CloseDay} day=${day} onClose=${() => setSheet(null)} />`}
    ${sheet === 'expense' && html`<${AddCost} onClose=${() => setSheet(null)} />`}
    ${sheet === 'transfer' && html`<${MoveMoney} onClose=${() => setSheet(null)} />`}
    ${sheet === 'check' && html`<${CheckWallet} onClose=${() => setSheet(null)} />`}`;
}

const TITLES = { sale: 'Sale', receive: 'Goods arrived', expense: 'Cost', transfer: 'Money moved', close: 'Day closed',
  paySupplier: 'Paid supplier', count: 'Stock count', damage: 'Damaged stock', aside: 'Set aside, first payment',
  asidePay: 'Set aside, payment', asideCancel: 'Set aside cancelled', checkPocket: 'Wallet checked', start: 'Shop started', sendBack: 'Sent back to supplier' };

function Movement({ move }) {
  const { shop } = useShop();
  const pockets = move.entries.filter((e) => POCKETS.includes(e.account));
  const names = (list) => list.map((e) => ACCOUNTS[e.account].name).join(', ');
  const [into, out] = [pockets.filter((e) => e.amount > 0), pockets.filter((e) => e.amount < 0)];
  const isMoved = into.length > 0 && out.length > 0;
  const amount = sum(isMoved ? into : pockets, (e) => e.amount);
  const where = isMoved ? `${names(out)} to ${names(into)}` : names(pockets) || 'No money moved';
  const sale = shop.sales.get(move.id);
  const title = sale?.back ? (sale.lines.length ? 'Exchange' : 'Return') : TITLES[move.type];
  return html`<li class="list-row flat"><span>${title}<small>${clock(move.at)}, ${shop.staff[move.by]?.name}${move.note && `, ${move.note}`}</small></span>
    <span class="quiet">${where}</span><b class="number">${amount > 0 && !isMoved ? '+' : ''}${format(amount)}</b></li>`;
}

function CloseDay({ day: today, onClose }) {
  const { shop, act, say, allowed } = useShop();
  // I keep the day I started with. Another window may close it and open the next one.
  const [day] = useState(today);
  const [small, setSmall] = useState(0);
  const [notes, setNotes] = useState({});
  const [note, setNote] = useState('');
  const [keep, setKeep] = useState(200000);
  const [step, setStep] = useState('count');
  const [id] = useState(crypto.randomUUID());
  const counted = small + sum(NOTES, (n) => n * (notes[n] ?? 0));
  const expected = balance(shop, 'cash');
  const difference = counted - expected;
  // A cashier counts without knowing the answer.
  const sees = allowed('reports');
  const toBank = Math.max(0, counted - keep);

  async function save() {
    if (!(await act(rules.close, { day: day.id, counted, notes, note, toBank }, id))) return;
    say('The day is closed. Good work.');
    onClose();
  }
  return html`<${Sheet} title="Close the day" onClose=${onClose}>
    ${step === 'count' ? html`
      <p class="quiet">Opened ${dayName(day.openedAt)}, ${clock(day.openedAt)}. Count every note in the drawer.</p>
      <div class="note-list">${NOTES.map((n) => html`<label><span>${format(n)}</span>
        <input type="number" inputmode="numeric" min="0" value=${notes[n] ?? ''} placeholder="0"
          onInput=${(e) => setNotes({ ...notes, [n]: Math.max(0, Math.floor(e.target.value)) })} />
        <b class="number">${format(n * (notes[n] ?? 0))}</b></label>`)}</div>
      <${Money} label="Smaller money, all together" value=${small} onInput=${setSmall} />
      <p class="bill-total"><span>Counted</span><b><${Ks} of=${counted} /></b></p>
      <div class="row end"><button class="main" onClick=${() => setStep('check')}>Compare</button></div>`
    : html`
      <p>You counted <b><${Ks} of=${counted} /></b>.${sees && html` The records say <b><${Ks} of=${expected} /></b>.`}</p>
      ${sees && html`<p class=${cx('figure', difference < 0 && 'alert')}>${difference ? html`<${Ks} of=${difference} />` : 'It matches'}</p>`}
      ${(!sees || difference !== 0) && html`<${Text} label=${sees ? 'What may have happened?' : 'Anything the manager should know?'} value=${note} onInput=${setNote} />`}
      <${Money} label="Leave in the drawer for tomorrow" value=${keep} onInput=${setKeep} hint=${`${format(toBank)} Ks goes to the bank.`} />
      <div class="row end"><button class="plain" onClick=${() => setStep('count')}>Count again</button>
        <button class="main" onClick=${save}>Close the day</button></div>`}
  <//>`;
}

const pocketNames = (list) => list.map((id) => [id, ACCOUNTS[id].name]);

function AddCost({ onClose }) {
  const { act, say } = useShop();
  const [form, setForm] = useState({ kind: 'transport', amount: 0, from: 'cash', note: '' });
  const [id] = useState(crypto.randomUUID());
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  const save = async (event) => {
    event.preventDefault();
    if (!(await act(rules.expense, form, id))) return;
    say('Cost saved.');
    onClose();
  };
  return html`<${Sheet} title="Add a cost" onClose=${onClose}><form class="stack" onSubmit=${save}>
    <${Money} label="Amount" value=${form.amount} onInput=${set('amount')} autofocus />
    <${Select} label="What for" value=${form.kind} onChange=${set('kind')} options=${pocketNames(EXPENSES)} />
    <${Select} label="Paid from" value=${form.from} onChange=${set('from')} options=${pocketNames(POCKETS)} />
    <${Text} label="Note" value=${form.note} onInput=${set('note')} />
    <div class="row end"><button class="main">Save cost</button></div></form><//>`;
}

function MoveMoney({ onClose }) {
  const { act, say } = useShop();
  const [form, setForm] = useState({ from: 'kbz', to: 'bank', amount: 0, fee: 0, note: '' });
  const [id] = useState(crypto.randomUUID());
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  const places = pocketNames([...POCKETS, 'owner']);
  const save = async (event) => {
    event.preventDefault();
    if (!(await act(rules.transfer, form, id))) return;
    say('Money moved.');
    onClose();
  };
  return html`<${Sheet} title="Move money" onClose=${onClose}><form class="stack" onSubmit=${save}>
    <div class="two"><${Select} label="From" value=${form.from} onChange=${set('from')} options=${places} />
      <${Select} label="To" value=${form.to} onChange=${set('to')} options=${places} /></div>
    <div class="two"><${Money} label="Amount" value=${form.amount} onInput=${set('amount')} />
      <${Money} label="Fee" value=${form.fee} onInput=${set('fee')} /></div>
    <p class="quiet">Choose “Owner money” when the owner puts money in or takes it out.</p>
    <div class="row end"><button class="main">Move it</button></div></form><//>`;
}

function CheckWallet({ onClose }) {
  const { shop, act, say } = useShop();
  const [pocket, setPocket] = useState('kbz');
  const [counted, setCounted] = useState(null);
  const [note, setNote] = useState('');
  const [id] = useState(crypto.randomUUID());
  const difference = counted - balance(shop, pocket);
  const save = async (event) => {
    event.preventDefault();
    if (!(await act(rules.checkPocket, { pocket, counted, note }, id))) return;
    say('Checked. The book now matches the app.');
    onClose();
  };
  return html`<${Sheet} title="Check a wallet" onClose=${onClose}><form class="stack" onSubmit=${save}>
    <${Select} label="Which one" value=${pocket} onChange=${setPocket} options=${pocketNames(['kbz', 'wave', 'card', 'bank'])} />
    <${Money} label="Amount shown in its own app" blank=${null} value=${counted} onInput=${setCounted} hint=${`Our book says ${format(balance(shop, pocket))} Ks.`} />
    ${counted !== null && difference !== 0 && html`<${Text} label=${`${format(difference)} Ks different. What happened?`} value=${note} onInput=${setNote} />`}
    <div class="row end"><button class="main">Save the check</button></div></form><//>`;
}

const PERIODS = [[7, '7 days'], [30, '30 days'], [90, '90 days']];

function Profit() {
  const { shop } = useShop();
  const [days, setDays] = useState(30);
  const period = daysBack(days);
  const p = profit(shop, period);
  const row = (r, sign = '') => html`<li class="list-row flat"><span>${r.name}</span><b class="number">${sign}${format(r.amount)}</b></li>`;
  return html`
    <${Pick} small label="Period" value=${days} onPick=${setDays} options=${PERIODS} />
    <p class=${cx('figure', p.net < 0 && 'alert')}><${Ks} of=${p.net} /></p>
    <p class="quiet">${p.net < 0 ? 'lost' : 'left for the owner'} after every cost, from <b><${Ks} of=${p.sales} /></b> of sales.</p>
    <${Bars} days=${byDay(shop, period)} />
    <div class="columns">
      <div><h3>Came in</h3><ul class="list">${p.income.map((r) => row(r))}</ul></div>
      <div><h3>Went out</h3><ul class="list">${p.costs.map((r) => row(r))}</ul></div>
    </div>`;
}

// One bar for each day. The table behind it is for screen readers.
function Bars({ days }) {
  const [at, setAt] = useState(null);
  const top = Math.max(1, ...days.map((d) => Math.abs(d.amount)));
  const hasMinus = days.some((d) => d.amount < 0);
  const best = days.reduce((a, b) => (b.amount > a.amount ? b : a));
  const shown = days[at] ?? best;
  return html`<figure class="bars" onPointerLeave=${() => setAt(null)}>
    <figcaption>${at === null ? 'Best day: ' : ''}${dayName(shown.at)}, <b><${Ks} of=${shown.amount} /></b></figcaption>
    <div class=${cx(hasMinus && 'has-minus')} aria-hidden="true">${days.map((d, i) => html`<i class=${cx(d === shown && 'on', d.amount < 0 && 'minus')} onPointerEnter=${() => setAt(i)}>
      <b style=${`height:${(Math.abs(d.amount) / top) * 100}%;--i:${i}`} /></i>`)}</div>
    <p aria-hidden="true"><span>${dayName(days[0].at)}</span><span>Today</span></p>
    <table class="hidden"><caption>Sales by day</caption>${days.map((d) => html`<tr><th>${dayName(d.at)}</th><td>${format(d.amount)}</td></tr>`)}</table>
  </figure>`;
}

function Own() {
  const { shop } = useShop();
  const { has, owes, worth } = owned(shop);
  const row = (r) => html`<li class="list-row flat"><span>${r.name}</span><b class="number">${format(r.amount)}</b></li>`;
  return html`<p class="figure"><${Ks} of=${worth} /></p>
    <p class="quiet">is what the shop is worth today: everything it has, minus everything it owes.</p>
    <div class="columns"><div><h3>We have</h3><ul class="list">${has.map(row)}</ul></div>
      <div><h3>We owe</h3><ul class="list">${owes.map(row)}</ul></div></div>
    <p class="quiet">Stock is counted at what it cost us, not at the selling price.</p>`;
}

function Best() {
  const { shop, allowed } = useShop();
  const isOwner = allowed('profit');
  const [days, setDays] = useState(30);
  const period = daysBack(days);
  const rows = bestSellers(shop, period, (v) => v.product);
  const sizes = bestSellers(shop, period, (v) => v.size).filter((r) => r.qty > 0).sort((a, b) => b.qty - a.qty).slice(0, 5);
  const asleep = sleeping(shop, 30);
  const photo = (id) => Object.values(shop.variants).find((v) => v.product === id).photo;
  const most = sizes[0]?.qty ?? 1;
  return html`
    <${Pick} small label="Period" value=${days} onPick=${setDays} options=${PERIODS} />
    <div class="scroll"><table class="report">
      <thead><tr><th>Item</th><th>Pieces</th><th>Sales</th>${isOwner && html`<th>Profit</th>`}<th>Sold through</th></tr></thead>
      <tbody>${rows.map((r) => html`<tr><th scope="row"><${Photo} of=${photo(r.key)} />${shop.products[r.key].name}</th>
        <td>${r.qty}</td><td>${format(r.total)}</td>${isOwner && html`<td>${format(r.profit)}</td>`}<td>${sellThrough(shop, period, r.key, r.qty)}%</td></tr>`)}</tbody>
    </table></div>
    <p class="quiet">Sold through: of all the pieces we had, how many are gone.</p>
    <div class="columns">
      <div><h3>Sizes people buy</h3>${sizes.map((s) => html`<div class="size-bar"><span>${s.key}</span><i style=${`width:${(s.qty / most) * 70}%`} /><b>${s.qty}</b></div>`)}</div>
      <div><h3>Not sold for 30 days</h3>${asleep.length ? html`<ul class="list">${asleep.map((a) => html`<li class="list-row flat">
        <span>${a.product.name}<small>${a.qty} pieces</small></span><b><${Ks} of=${a.value} /></b></li>`)}</ul>`
        : html`<${Empty} title="Everything is moving">No item has been sitting for 30 days.<//>`}</div>
    </div>`;
}

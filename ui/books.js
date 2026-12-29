import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { ACCOUNTS, EXPENSES, POCKETS } from '../engine/ledger.js';
import { format, isMoney, sum } from '../engine/money.js';
import { bestSellers, byDay, counts, owned, periodOf, PERIODS, profit, sellThrough, sleeping, startOfDay, tradingDay } from '../engine/reports.js';
import { balance, openDay } from '../engine/state.js';
import { clock, cx, dayName, Empty, Field, fullDate, Ks, many, Money, NOTES, Photo, Pick, Select, Sheet, Text } from './parts.js';
import { useDay, useShop } from './store.js';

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
  const period = periodOf('today');
  const seen = allowed('reports');
  const isOwner = allowed('profit');
  const ownersOnly = ['transfer', 'checkPocket', 'start', 'payTax'];
  const now = profit(shop, period);
  const { sales, average, pieces } = counts(shop, period);
  const [limit, setLimit] = useState(40);
  // What left the bank or a wallet is not for a manager. Money from customers is, because it is on the receipts too.
  const leftBank = (j) => j.entries.some((e) => POCKETS.includes(e.account) && e.account !== 'cash' && e.amount < 0);
  const moves = shop.journal.filter((j) => j.at >= period.from && (isOwner || !(ownersOnly.includes(j.type) || leftBank(j)))).reverse();
  const isOvernight = day && day.openedAt < period.from;
  const sinceOpen = isOvernight && tradingDay(day);
  const taxOwed = -balance(shop, 'tax');
  return html`
    ${!day && html`<div class="notice"><p>The day is closed. Open it to start selling.</p>
      <button class="main" onClick=${() => act(rules.open)}>Open the day</button></div>`}
    ${isOvernight && html`<div class="notice"><p>This day is still open since ${dayName(day.openedAt)}, ${clock(day.openedAt)}.
      ${seen && html` It has <b><${Ks} of=${profit(shop, sinceOpen).sales} /></b> from ${many(counts(shop, sinceOpen).sales, 'sale')}. The numbers below are only from after midnight.`} Close it when you count the drawer.</p></div>`}
    ${seen && html`<p class="figure"><${Ks} of=${now.sales} /></p>
      <p class="quiet">sold today, after returns${shop.settings.tax > 0 && ' and without tax'}.
        ${isOwner && html` <b><${Ks} of=${now.gross} /></b> of it is profit before rent and wages.`}</p>`}
    <div class="facts"><p><b>${sales}</b> ${sales === 1 ? 'sale' : 'sales'}</p><p><b>${pieces}</b> ${pieces === 1 ? 'piece' : 'pieces'}</p>
      ${seen && html`<p><b><${Ks} of=${average} /></b> a sale on average, after returns</p>`}</div>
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
      ${allowed('money') && taxOwed > 0 && html`<button class="second" onClick=${() => setSheet('tax')}>Pay tax</button>`}
    </div>
    ${seen && html`<h3>Today’s money book</h3>
      <ul class="list">${moves.slice(0, limit).map((m) => html`<${Movement} key=${m.id} move=${m} />`)}</ul>
      ${moves.length > limit && html`<button class="second" onClick=${() => setLimit(limit + 100)}>Show earlier</button>`}
      ${!moves.length && html`<p class="quiet">Nothing yet today.</p>`}`}
    ${sheet === 'close' && html`<${CloseDay} day=${day} onClose=${() => setSheet(null)} />`}
    ${sheet === 'expense' && allowed('expense') && html`<${AddCost} onClose=${() => setSheet(null)} />`}
    ${sheet === 'transfer' && allowed('money') && html`<${MoveMoney} onClose=${() => setSheet(null)} />`}
    ${sheet === 'check' && allowed('money') && html`<${CheckWallet} onClose=${() => setSheet(null)} />`}
    ${sheet === 'tax' && allowed('money') && html`<${PayTax} onClose=${() => setSheet(null)} />`}`;
}

const TITLES = { sale: 'Sale', receive: 'Goods arrived', expense: 'Cost', transfer: 'Money moved', close: 'Day closed',
  paySupplier: 'Paid supplier', count: 'Stock count', damage: 'Damaged stock', aside: 'Set aside, first payment',
  part: 'Part payment for a bill', partBack: 'Part payment given back', payTax: 'Tax paid',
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
  const { shop, act, say, sure, allowed } = useShop();
  // I keep the day I started with. Another window may close it and open the next one.
  const [day] = useState(today);
  const [small, setSmall] = useState(0);
  const [notes, setNotes] = useState({});
  const [note, setNote] = useState('');
  // Everything stays in the drawer until somebody says how much really goes to the bank.
  const [toBank, setToBank] = useState(0);
  const [step, setStep] = useState('count');
  const [id] = useState(crypto.randomUUID());
  const counted = small + sum(NOTES, (n) => n * (notes[n] ?? 0));
  // The number the records had when the counting began. The rule refuses if money moved since then.
  const [expected, setExpected] = useState(balance(shop, 'cash'));
  const difference = counted - expected;
  const open = Object.values(shop.bills).filter((b) => b.parts.length);
  // A cashier counts without knowing the answer.
  const sees = allowed('reports');

  function compare() {
    if (!isMoney(counted)) return say('Check the smaller money.', 'bad');
    setStep('check');
  }
  async function save() {
    if (!isMoney(toBank) || toBank > counted) return say('You cannot take more than you counted.', 'bad');
    const wrong = sees && difference ? ` The records say ${format(expected)} Ks, so ${format(Math.abs(difference))} Ks is written down as ${difference < 0 ? 'lost' : 'found'}.` : '';
    const text = `You counted ${format(counted)} Ks.${wrong} ${format(toBank)} Ks goes to the bank and ${format(counted - toBank)} Ks stays in the drawer. This cannot be undone.`;
    if (!(await sure('Close the day?', text, 'Close it'))) return;
    if (!(await act(rules.close, { day: day.id, counted, notes, note, toBank, shown: expected }, id))) {
      // Somebody sold while we counted. The next count starts from the new number.
      if (balance(shop, 'cash') === expected) return;
      setExpected(balance(shop, 'cash'));
      return setStep('count');
    }
    say('The day is closed. Good work.');
    onClose();
  }
  return html`<${Sheet} title="Close the day" onClose=${onClose}>
    ${step === 'count' ? html`
      <p class="quiet">Opened ${dayName(day.openedAt)}, ${clock(day.openedAt)}. Count every note in the drawer.</p>
      ${open.length > 0 && html`<p class="notice">${many(open.length, 'bill')} with wallet money in ${open.length === 1 ? 'is' : 'are'} not finished. ${open.length === 1 ? 'It stays' : 'They stay'} on hold, and the money is safe in the books.</p>`}
      <div class="note-list">${NOTES.map((n) => html`<label><span>${format(n)}</span>
        <input type="number" inputmode="numeric" min="0" value=${notes[n] ?? ''} placeholder="0"
          onInput=${(e) => setNotes({ ...notes, [n]: Math.max(0, Math.floor(e.target.value)) })} />
        <b class="number">${format(n * (notes[n] ?? 0))}</b></label>`)}</div>
      <${Money} label="Smaller money, all together" value=${small} onInput=${setSmall} />
      <p class="bill-total"><span>Counted</span><b><${Ks} of=${counted} /></b></p>
      <div class="row end"><button class="main" onClick=${compare}>Compare</button></div>`
    : html`
      <p>You counted <b><${Ks} of=${counted} /></b>.${sees && html` The records say <b><${Ks} of=${expected} /></b>.`}</p>
      ${sees && html`<p class="quiet">Since it opened: ${many(counts(shop, tradingDay(day)).sales, 'sale')}, <${Ks} of=${profit(shop, tradingDay(day)).sales} /> after returns.</p>`}
      ${sees && html`<p class=${cx('figure', difference < 0 && 'alert')}>${difference ? html`<${Ks} of=${difference} />` : 'It matches'}</p>`}
      ${(!sees || difference !== 0) && html`<${Text} label=${sees ? 'What may have happened?' : 'Anything the manager should know?'} value=${note} onInput=${setNote} />`}
      <${Money} label="Goes to the bank now" value=${toBank} onInput=${setToBank} hint=${`${format(counted - toBank)} Ks stays in the drawer for tomorrow.`} />
      <div class="row end"><button class="plain" onClick=${() => setStep('count')}>Count again</button>
        <button class="main" onClick=${save}>Close the day</button></div>`}
  <//>`;
}

const pocketNames = (list) => list.map((id) => [id, ACCOUNTS[id].name]);

// What a pocket has now, for the question before money leaves it. Only the owner may see that for the bank and the wallets.
// The same number goes to the rule. If it changed while the question was open, nothing is saved.
const seenIn = (shop, sees, from) => ((from === 'cash' || sees) && POCKETS.includes(from) ? balance(shop, from) : undefined);
const leaves = (had, from, amount) => (had === undefined ? '' : ` ${format(had - amount)} Ks stays in ${ACCOUNTS[from].name}.`);

function AddCost({ onClose }) {
  const { shop, act, say, sure, allowed } = useShop();
  const [form, setForm] = useState({ kind: 'transport', amount: 0, from: 'cash', note: '' });
  const day = useDay();
  const [id] = useState(crypto.randomUUID());
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  const save = async (event) => {
    event.preventDefault();
    if (!form.amount) return say('Enter the amount.', 'bad');
    const had = seenIn(shop, allowed('money'), form.from);
    const text = `${format(form.amount)} Ks for ${ACCOUNTS[form.kind].name}, from ${ACCOUNTS[form.from].name}.${leaves(had, form.from, form.amount)} This cannot be undone.`;
    if (!(await sure('Save this cost?', text, 'Save it'))) return;
    if (!(await act(rules.expense, { ...form, had, day }, id))) return;
    say('Cost saved.');
    onClose();
  };
  return html`<${Sheet} title="Add a cost" onClose=${onClose}><form class="stack" onSubmit=${save}>
    <${Money} label="Amount" value=${form.amount} onInput=${set('amount')} autofocus />
    <${Select} label="What for" value=${form.kind} onChange=${set('kind')} options=${pocketNames(EXPENSES)} />
    <${Select} label="Paid from" value=${form.from} onChange=${set('from')} options=${pocketNames(rules.spendingPockets(shop))} />
    ${form.from !== 'cash' && !allowed('money') && html`<p class="quiet">Money from the bank or a wallet needs the owner’s PIN.</p>`}
    <${Text} label="Note" value=${form.note} onInput=${set('note')} />
    <div class="row end"><button class="main">Save cost</button></div></form><//>`;
}

function MoveMoney({ onClose }) {
  const { shop, act, say, sure } = useShop();
  const [form, setForm] = useState({ from: 'kbz', to: 'bank', amount: 0, fee: 0, note: '' });
  const day = useDay();
  const [id] = useState(crypto.randomUUID());
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  const places = pocketNames([...POCKETS, 'owner']);
  const save = async (event) => {
    event.preventDefault();
    if (!form.amount) return say('Enter the amount.', 'bad');
    const had = seenIn(shop, true, form.from);
    const text = `${format(form.amount)} Ks from ${ACCOUNTS[form.from].name} to ${ACCOUNTS[form.to].name}${form.fee ? `, and ${format(form.fee)} Ks fee` : ''}.${leaves(had, form.from, form.amount + form.fee)} This cannot be undone.`;
    if (!(await sure('Move this money?', text, 'Move it'))) return;
    if (!(await act(rules.transfer, { ...form, had, day }, id))) return;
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
  const { shop, act, say, sure } = useShop();
  const [pocket, setPocket] = useState(shop.settings.ways.find((w) => w !== 'cash') ?? 'bank');
  const [counted, setCounted] = useState(null);
  // The number our book had when the person looked at the app. A payment that comes in later belongs to the next look.
  const [shown, setShown] = useState(balance(shop, pocket));
  const day = useDay();
  const [note, setNote] = useState('');
  const [id] = useState(crypto.randomUUID());
  const startAt = (id) => {
    setPocket(id);
    setShown(balance(shop, id));
    setCounted(null);
  };
  const difference = counted - shown;
  const save = async (event) => {
    event.preventDefault();
    if (counted === null) return say('Enter what the app shows.', 'bad');
    const text = `The book changes from ${format(shown)} to ${format(counted)} Ks, and ${format(Math.abs(difference))} Ks becomes ${difference < 0 ? 'a loss' : 'a gain'}. This cannot be undone.`;
    if (difference && !(await sure('Change the book?', text, 'Change it'))) return;
    if (!(await act(rules.checkPocket, { pocket, counted, note, shown, day }, id))) return balance(shop, pocket) !== shown && startAt(pocket);
    say('Checked. The book now matches the app.');
    onClose();
  };
  return html`<${Sheet} title="Check a wallet" onClose=${onClose}><form class="stack" onSubmit=${save}>
    <${Select} label="Which one" value=${pocket} onChange=${startAt} options=${pocketNames(['kbz', 'wave', 'card', 'bank'])} />
    <${Money} key=${`${pocket} ${shown}`} label="Amount shown in its own app" blank=${null} value=${counted} onInput=${setCounted} hint=${`Our book says ${format(shown)} Ks.`} />
    ${counted !== null && difference !== 0 && html`<${Text} label=${`${format(difference)} Ks different. What happened?`} value=${note} onInput=${setNote} />`}
    <div class="row end"><button class="main">Save the check</button></div></form><//>`;
}

function PayTax({ onClose }) {
  const { shop, act, say, sure } = useShop();
  const owed = -balance(shop, 'tax');
  const [form, setForm] = useState({ amount: owed, from: 'bank', note: '' });
  const day = useDay();
  const [id] = useState(crypto.randomUUID());
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  const save = async (event) => {
    event.preventDefault();
    if (!form.amount || form.amount > owed) return say(`Enter an amount up to ${format(owed)} Ks.`, 'bad');
    const had = seenIn(shop, true, form.from);
    const text = `${format(form.amount)} Ks from ${ACCOUNTS[form.from].name}. ${format(owed - form.amount)} Ks of tax is left to pay.${leaves(had, form.from, form.amount)} This cannot be undone.`;
    if (!(await sure('Save this tax payment?', text, 'Save it'))) return;
    if (!(await act(rules.payTax, { ...form, shown: owed, had, day }, id))) return;
    say('Tax payment saved.');
    onClose();
  };
  return html`<${Sheet} title="Pay tax" onClose=${onClose}><form class="stack" onSubmit=${save}>
    <p class="quiet">The prices had ${format(owed)} Ks of tax inside that is not paid yet. It was never our money, so paying it is not a cost.</p>
    <${Money} label="Amount" value=${form.amount} onInput=${set('amount')} />
    <${Select} label="Paid from" value=${form.from} onChange=${set('from')} options=${pocketNames(rules.spendingPockets(shop))} />
    <${Text} label="Note" value=${form.note} onInput=${set('note')} hint="For example: October to December." />
    <div class="row end"><button class="main">Save payment</button></div></form><//>`;
}

// Which days a report is about. Both reports ask it the same way.
function usePeriod() {
  const [kind, setKind] = useState('days30');
  const [dates, setDates] = useState(() => {
    const { from, to } = periodOf('lastMonth');
    return { from: new Date(from).toLocaleDateString('en-CA'), to: new Date(to).toLocaleDateString('en-CA') };
  });
  const field = (key, label) => html`<${Field} label=${label}><input type="date" value=${dates[key]} required
    onInput=${(e) => e.target.value && setDates({ ...dates, [key]: e.target.value })} /><//>`;
  const period = periodOf(kind, Date.now(), dates);
  const isOneDay = startOfDay(period.from) === startOfDay(period.to);
  const picker = html`<div class="stack">
    <${Pick} small label="Period" value=${kind} onPick=${setKind} options=${Object.entries(PERIODS)} />
    ${kind === 'dates' && html`<div class="two narrow">${field('from', 'From')}${field('to', 'To')}</div>`}
    <p class="quiet">${fullDate(period.from)}${!isOneDay && ` to ${fullDate(period.to)}`}</p></div>`;
  return [period, picker];
}

function Profit() {
  const { shop } = useShop();
  const [period, picker] = usePeriod();
  const p = profit(shop, period);
  const row = (r, sign = '') => html`<li class="list-row flat"><span>${r.name}</span><b class="number">${sign}${format(r.amount)}</b></li>`;
  return html`
    ${picker}
    <p class=${cx('figure', p.net < 0 && 'alert')}><${Ks} of=${p.net} /></p>
    <p class="quiet">Net ${p.net < 0 ? 'loss' : 'profit'} for these days, after every cost, from <b><${Ks} of=${p.sales} /></b> of sales.</p>
    ${p.sales !== 0 && html`<${Bars} days=${byDay(shop, period)} />`}
    <div class="columns">
      <div><h3>Income</h3><ul class="list">${p.income.map((r) => row(r))}</ul></div>
      <div><h3>Expenses</h3><ul class="list">${p.costs.map((r) => row(r))}</ul></div>
    </div>`;
}

// One bar for each day. The table below has the same numbers, for a keyboard or a screen reader.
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
    <p aria-hidden="true"><span>${dayName(days[0].at)}</span><span>${dayName(days.at(-1).at)}</span></p>
    <details><summary>Sales by day in a table</summary><table class="report">${days.map((d) => html`<tr><th scope="row">${dayName(d.at)}</th><td>${format(d.amount)}</td></tr>`)}</table></details>
  </figure>`;
}

function Own() {
  const { shop } = useShop();
  const { has, owes, worth } = owned(shop);
  const row = (r) => html`<li class="list-row flat"><span>${r.name}</span><b class="number">${format(r.amount)}</b></li>`;
  return html`<p class="figure"><${Ks} of=${worth} /></p>
    <p class="quiet">Net assets at recorded cost: everything the shop has, minus everything it owes.</p>
    <div class="columns"><div><h3>We have</h3><ul class="list">${has.map(row)}</ul></div>
      <div><h3>We owe</h3><ul class="list">${owes.map(row)}</ul></div></div>
    <p class="quiet">Stock is counted at what it cost us, not at the selling price.</p>`;
}

function Best() {
  const { shop, allowed } = useShop();
  const isOwner = allowed('profit');
  const [period, picker] = usePeriod();
  const rows = bestSellers(shop, period, (v) => v.product);
  const sizes = bestSellers(shop, period, (v) => v.size).filter((r) => r.qty > 0).sort((a, b) => b.qty - a.qty).slice(0, 5);
  const asleep = sleeping(shop, 30);
  const photo = (id) => Object.values(shop.variants).find((v) => v.product === id).photo;
  const most = sizes[0]?.qty ?? 1;
  return html`
    ${picker}
    ${!rows.length && html`<${Empty} title="Nothing sold in these days" />`}
    ${rows.length > 0 && html`<div class="scroll"><table class="report">
      <thead><tr><th>Item</th><th>Pieces</th><th>Sales</th>${isOwner && html`<th>Profit</th>`}<th>Sold through</th></tr></thead>
      <tbody>${rows.map((r) => html`<tr><th scope="row"><${Photo} of=${photo(r.key)} />${shop.products[r.key].name}</th>
        <td>${r.qty}</td><td>${format(r.total)}</td>${isOwner && html`<td>${format(r.profit)}</td>`}<td>${sellThrough(shop, period, r.key, r.qty)}%</td></tr>`)}</tbody>
    </table></div>
    <p class="quiet">Sold through: of all the pieces we had, how many are gone.</p>`}
    <div class="columns">
      <div><h3>Sizes people buy</h3>${sizes.map((s) => html`<div class="size-bar"><span>${s.key}</span><i style=${`width:${(s.qty / most) * 70}%`} /><b>${s.qty}</b></div>`)}</div>
      <div><h3>Not sold for 30 days</h3>${asleep.length ? html`<ul class="list">${asleep.map((a) => html`<li class="list-row flat">
        <span>${a.product.name}<small>${a.qty} pieces</small></span><b><${Ks} of=${a.value} /></b></li>`)}</ul>`
        : html`<${Empty} title="Nothing here">No stock older than 30 days without a sale.<//>`}</div>
    </div>`;
}

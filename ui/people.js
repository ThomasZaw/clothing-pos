import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { format, plainDigits, roundDown, sum } from '../engine/money.js';
import { cx, dayName, Empty, fullDate, Icon, Ks, many, Money, Photo, Pick, Sheet, Text, variantName } from './parts.js';
import { Receipt, Slip, WAYS } from './receipt.js';
import { useDay, useShop } from './store.js';

const find = (shop, text) => {
  const words = text.toLowerCase().trim();
  return Object.values(shop.customers)
    .filter((c) => c.name.toLowerCase().includes(words) || c.phone.includes(plainDigits(words) || '-'))
    .sort((a, b) => a.name.localeCompare(b.name));
};

function CustomerForm({ customer = { name: '', phone: '' }, onSaved }) {
  const { act } = useShop();
  const [form, setForm] = useState(customer);
  const [was] = useState(customer.id && customer);
  const [id] = useState(customer.id ?? crypto.randomUUID());
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  async function save(event) {
    event.preventDefault();
    if (await act(rules.customer, { ...form, id, was })) onSaved(id);
  }
  return html`<form class="stack" onSubmit=${save}>
    <${Text} label="Name" value=${form.name} onInput=${set('name')} required />
    <${Text} label="Phone" value=${form.phone} onInput=${set('phone')} inputmode="tel" required />
    <div class="row end"><button class="main">Save customer</button></div>
  </form>`;
}

export function CustomerPicker({ onPick, onClose }) {
  const { shop, cart } = useShop();
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const found = find(shop, text);
  const typed = /^\+?[\d၀-၉]/.test(text.trim()) ? { name: '', phone: text } : { name: text, phone: '' };
  if (adding) {
    return html`<${Sheet} title="New customer" onClose=${onClose}>
      <${CustomerForm} customer=${typed} onSaved=${onPick} />
    <//>`;
  }
  return html`<${Sheet} title="Who is buying?" onClose=${onClose}>
    <${Text} label="Name or phone" value=${text} onInput=${setText} autofocus />
    <ul class="list short">
      ${found.slice(0, 6).map((c) => html`<li key=${c.id}><button class="list-row" onClick=${() => onPick(c.id)}>
        <span>${c.name}<small>${c.phone}</small></span>
        <span class="quiet">${rules.memberLevel(shop, c.id)?.name}</span></button></li>`)}
    </ul>
    <div class="row end">
      ${cart.customer && html`<button class="plain" onClick=${() => onPick(null)}>No customer</button>`}
      <button class="second" onClick=${() => setAdding(true)}>New customer</button>
    </div>
  <//>`;
}
export function People() {
  const { shop } = useShop();
  const [tab, setTab] = useState('customers');
  const [text, setText] = useState('');
  const [open, setOpen] = useState(null);
  const waiting = Object.values(shop.asides).filter((a) => a.status === 'waiting');
  const found = find(shop, text);

  return html`<div class="page">
    <header class="page-top">
      <h1>${tab === 'customers' ? 'Customers' : 'Set aside'}</h1>
      <${Pick} label="Show" value=${tab} onPick=${setTab}
        options=${[['customers', 'Customers'], ['aside', `Set aside (${waiting.length})`]]} />
    </header>
    ${tab === 'customers' ? html`
      <div class="tools">
        <div class="find"><${Icon} name="search" /><input value=${text} onInput=${(e) => setText(e.target.value)}
          placeholder="Name or phone" aria-label="Name or phone" /></div>
        <button class="second" onClick=${() => setOpen('new')}>New customer</button>
      </div>
      <ul class="list">
        ${found.map((c) => html`<li key=${c.id}><button class="list-row" onClick=${() => setOpen(c.id)}>
          <span>${c.name}<small>${c.phone}</small></span>
          <span class="level">${rules.memberLevel(shop, c.id)?.name}</span>
          <b><${Ks} of=${rules.spentBy(shop, c.id)} /></b>
        </button></li>`)}
      </ul>
      ${!found.length && html`<${Empty} title="Nobody found">Check the spelling, or add a new customer.<//>`}`
      : html`<${Waiting} items=${waiting} />`}
    ${open === 'new' && html`<${Sheet} title="New customer" onClose=${() => setOpen(null)}>
      <${CustomerForm} onSaved=${setOpen} /><//>`}
    ${open && open !== 'new' && html`<${Customer} id=${open} onClose=${() => setOpen(null)} />`}
  </div>`;
}

function Customer({ id, onClose }) {
  const { shop, setCart, hasMoney, go } = useShop();
  const [editing, setEditing] = useState(false);
  const customer = shop.customers[id];
  const sales = [...shop.sales.values()].filter((s) => s.customer === id).reverse();
  const spent = rules.spentBy(shop, id);
  const now = rules.memberLevel(shop, id);
  const next = shop.settings.levels.find((l) => l.from > spent);
  const from = now?.from ?? 0;
  const sell = () => {
    if (hasMoney()) return;
    setCart({ customer: id });
    go('sell');
  };
  return html`<${Sheet} title=${customer.name} onClose=${onClose} side>
    ${editing ? html`<${CustomerForm} customer=${customer} onSaved=${() => setEditing(false)} />` : html`
      <p class="quiet">${customer.phone}</p>
      <p class="figure"><${Ks} of=${spent} /></p>
      <p>${now ? `${now.name} member, ${now.percent}% off` : 'Not a member yet'}</p>
      ${next && html`<div class="meter"><i style=${`width:${((spent - from) / (next.from - from)) * 100}%`} /></div>
        <p class="quiet">${format(next.from - spent)} Ks more to ${next.name}</p>`}
      <div class="row"><button class="main" onClick=${sell}>Sell to this customer</button>
        <button class="second" onClick=${() => setEditing(true)}>Change details</button></div>
      <h3>Bought here</h3>
      <ul class="list">${sales.slice(0, 12).map((s) => html`<li class="list-row flat" key=${s.id}>
        <span>${s.lines.map((l) => l.name).join(', ') || 'Return'}
          <small>${fullDate(s.at)}</small></span><b>${format(s.total - (s.back?.credit ?? 0))}</b></li>`)}</ul>
      ${!sales.length && html`<p class="quiet">Nothing yet.</p>`}`}
  <//>`;
}

function Waiting({ items }) {
  const { shop } = useShop();
  const [open, setOpen] = useState(null);
  // The last one may be collected now, and its receipt is still open.
  const pieces = (item) => sum(item.lines, (l) => l.qty);
  if (!items.length && !open) return html`<${Empty} title="Nothing is waiting">Set a piece aside from the bill on the Sell screen.<//>`;
  return html`<ul class="list">
    ${items.map((item) => {
      const variant = shop.variants[item.lines[0].variant];
      const isLate = item.collectBy < Date.now();
      return html`<li key=${item.id}><button class="list-row" onClick=${() => setOpen(item)}>
        <${Photo} of=${variant.photo} />
        <span>${shop.customers[item.customer].name}<small>${shop.products[variant.product].name}, ${variantName(variant)}${pieces(item) > 1 && ` and ${many(pieces(item) - 1, 'more piece')}`}</small>
          <small class=${cx(isLate && 'alert')}>${isLate ? 'Late since' : 'Until'} ${dayName(item.collectBy)}</small></span>
        <b><${Ks} of=${item.total - item.paid} /><small> left</small></b>
      </button></li>`;
    })}
  </ul>
  ${open && html`<${AsideSheet} key=${`${open.id} ${open.paid}`} item=${open} onClose=${() => setOpen(null)} />`}`;
}

function AsideSheet({ item, onClose }) {
  const { shop, act, say, sure } = useShop();
  // I keep the number from this screen. The item itself changes when another window takes a payment.
  const { paid } = item;
  const left = item.total - paid;
  const [amount, setAmount] = useState(left);
  const [way, setWay] = useState(shop.settings.ways[0]);
  const [saleId, setSaleId] = useState(null);
  const [fee, setFee] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const [id] = useState(crypto.randomUUID());
  const day = useDay();
  const ways = shop.settings.ways.map((w) => [w, WAYS[w]]);
  // Cash is rounded down, the same as on the Pay screen. So 28,000 finishes a rest of 28,049.
  const enough = way === 'cash' ? roundDown(left, shop.settings.cashStep) : left;
  const all = amount >= enough;
  const back = paid - fee;

  async function pay(event) {
    event.preventDefault();
    const rule = all ? rules.asideCollect : rules.asidePay;
    if (!(await act(rule, { aside: item.id, payments: left ? [{ way, amount, given: amount }] : [], shown: left, day }, id))) return;
    if (all) return setSaleId(id);
    say('Payment saved.');
    onClose();
  }
  async function cancel(event) {
    event.preventDefault();
    const text = `${shop.customers[item.customer].name} gets ${format(back)} Ks back in ${WAYS[way]}. Put ${many(sum(item.lines, (l) => l.qty), 'piece')} back on the shelf. This cannot be undone.`;
    if (!(await sure('Cancel this set aside?', text, 'Cancel it'))) return;
    if (!(await act(rules.asideCancel, { aside: item.id, fee, way, shown: paid, day }, id))) return;
    say(`Back on the shelf. Give back ${format(back)} Ks.`);
    onClose();
  }
  const sale = shop.sales.get(saleId);
  if (sale) {
    return html`<${Sheet} title="Paid and collected" onClose=${onClose}>
      ${sale.change > 0 && html`<p class="figure">Change <${Ks} of=${sale.change} /></p>`}
      <${Receipt} shop=${shop} sale=${sale} />
      <div class="row end"><button class="second" onClick=${() => print()}>Print</button>
        <button class="main" onClick=${onClose}>Done</button></div><//>`;
  }
  return html`<${Sheet} title=${shop.customers[item.customer].name} onClose=${onClose}>
    <p class="quiet">${item.no && `Number ${item.no}. `}${format(item.paid)} Ks paid of ${format(item.total)} Ks.</p>
    <ul class="list">${item.lines.map((line) => {
      const variant = shop.variants[line.variant];
      return html`<li class="list-row flat" key=${line.variant}><${Photo} of=${variant.photo} />
        <span>${shop.products[variant.product].name}<small>${variantName(variant)}</small></span><b>${many(line.qty, 'piece')}</b></li>`;
    })}</ul>
    ${cancelling ? html`<form class="stack" onSubmit=${cancel}>
      <${Money} label="Keep as a fee" value=${fee} onInput=${setFee} hint=${`The customer gets ${format(Math.max(0, item.paid - fee))} Ks back.`} />
      <${Pick} label="Give back with" value=${way} onPick=${setWay} options=${ways} />
      <div class="row end"><button type="button" class="plain" onClick=${() => setCancelling(false)}>Keep it aside</button>
        <button class="main">Cancel and give back</button></div>
    </form>` : html`<form class="stack" onSubmit=${pay}>
      <${Money} label="Pays now" value=${amount} onInput=${setAmount} hint=${enough < left && `${format(enough)} Ks is enough. Cash is rounded down.`} />
      <${Pick} label="How" value=${way} onPick=${setWay} options=${ways} />
      <div class="row end"><button type="button" class="plain" onClick=${() => setCancelling(true)}>Cancel this</button>
        <button class="main">${all ? 'Pay and collect' : 'Save payment'}</button></div>
    </form>
    <details><summary>Paper for the customer</summary><${Slip} shop=${shop} item=${item} />
      <div class="row center"><button class="second" onClick=${() => print()}><${Icon} name="print" /> Print</button></div></details>`}
  <//>`;
}

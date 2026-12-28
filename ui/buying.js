import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { format, sum } from '../engine/money.js';
import { lowStock } from '../engine/reports.js';
import { stockOf } from '../engine/state.js';
import { dayName, Empty, Ks, many, Money, Photo, Pick, Select, Sheet, Stepper, Text, variantName } from './parts.js';
import { WAYS } from './receipt.js';
import { useShop } from './store.js';

const status = (order) => {
  if (order.open) return order.receivedAt ? 'Part arrived' : 'On the way';
  return order.owed > 0 ? 'To pay' : 'Finished';
};

export function Buying() {
  const { shop } = useShop();
  const [open, setOpen] = useState(null);
  const orders = Object.values(shop.orders).reverse();
  const owed = sum(orders, (o) => o.owed);
  const order = shop.orders[open];
  return html`
    <div class="facts">
      <p><b><${Ks} of=${owed} /></b> to pay suppliers</p>
      <p><b>${orders.filter((o) => o.open).length}</b> orders on the way</p>
    </div>
    <div class="tools"><button class="main" onClick=${() => setOpen('new')}>New order</button>
      <button class="second" onClick=${() => setOpen('supplier')}>New supplier</button></div>
    <ul class="list">${orders.map((o) => html`<li key=${o.id}><button class="list-row" onClick=${() => setOpen(o.id)}>
      <span>${shop.suppliers[o.supplier].name}<small>${dayName(o.at)}, ${many(sum(o.lines, (l) => l.qty), 'piece')}</small></span>
      <span class="quiet">${status(o)}</span>
      <b><${Ks} of=${o.owed || o.total} /></b></button></li>`)}</ul>
    ${!orders.length && html`<${Empty} title="No orders yet">Start with the sizes that are running low.<//>`}
    ${open === 'new' && html`<${NewOrder} onClose=${() => setOpen(null)} />`}
    ${open === 'supplier' && html`<${NewSupplier} onClose=${() => setOpen(null)} />`}
    ${order && html`<${Order} order=${order} onClose=${() => setOpen(null)} />`}`;
}

function NewSupplier({ onClose }) {
  const { act } = useShop();
  const [form, setForm] = useState({ id: crypto.randomUUID(), name: '', phone: '' });
  const save = async (event) => {
    event.preventDefault();
    if (await act(rules.supplier, form)) onClose();
  };
  return html`<${Sheet} title="New supplier" onClose=${onClose}><form class="stack" onSubmit=${save}>
    <${Text} label="Name" value=${form.name} onInput=${(name) => setForm({ ...form, name })} required />
    <${Text} label="Phone" value=${form.phone} onInput=${(phone) => setForm({ ...form, phone })} inputmode="tel" />
    <div class="row end"><button class="main">Save supplier</button></div></form><//>`;
}

function NewOrder({ onClose }) {
  const { shop, act, say } = useShop();
  const suppliers = Object.values(shop.suppliers);
  const [id] = useState(crypto.randomUUID());
  const [supplier, setSupplier] = useState(suppliers[0]?.id);
  const [product, setProduct] = useState('');
  // The order starts with what is running low, because that is why people open this page.
  const [lines, setLines] = useState(() => lowStock(shop).slice(0, 12).map(({ variant, left }) => ({
    variant: variant.id, qty: Math.max(1, 6 - left), cost: rules.averageCost(shop, variant.id),
  })));
  const change = (i, changes) => setLines(lines.map((l, j) => (i === j ? { ...l, ...changes } : l)).filter((l) => l.qty));
  const addProduct = (productId) => {
    const extra = Object.values(shop.variants)
      .filter((v) => v.product === productId && v.active && !lines.some((l) => l.variant === v.id))
      .map((v) => ({ variant: v.id, qty: 1, cost: rules.averageCost(shop, v.id) }));
    setLines([...lines, ...extra]);
    setProduct('');
  };
  const total = sum(lines, (l) => l.qty * l.cost);

  async function save() {
    if (!(await act(rules.order, { supplier, lines }, id))) return;
    say('Order saved.');
    onClose();
  }
  return html`<${Sheet} title="New order" onClose=${onClose} wide>
    <div class="two">
      <${Select} label="Supplier" value=${supplier} onChange=${setSupplier} options=${suppliers.map((s) => [s.id, s.name])} />
      <${Select} label="Add an item" value=${product} onChange=${addProduct}
        options=${[['', 'Choose'], ...Object.values(shop.products).map((p) => [p.id, p.name])]} />
    </div>
    <ul class="list">${lines.map((line, i) => {
      const variant = shop.variants[line.variant];
      return html`<li class="list-row flat order-line" key=${line.variant}>
        <${Photo} of=${variant.photo} />
        <span>${shop.products[variant.product].name}<small>${variantName(variant)}, ${stockOf(shop, variant.id).free} left</small></span>
        <${Stepper} value=${line.qty} onChange=${(qty) => change(i, { qty })} label="Pieces" />
        <${Money} label="Cost each" value=${line.cost} onInput=${(cost) => change(i, { cost })} /></li>`;
    })}</ul>
    <p class="bill-total"><span>Order total</span><b><${Ks} of=${total} /></b></p>
    <div class="row end"><button class="main" disabled=${!lines.length} onClick=${save}>Save order</button></div>
  <//>`;
}

function Order({ order, onClose }) {
  const { shop } = useShop();
  return html`<${Sheet} title=${shop.suppliers[order.supplier].name} onClose=${onClose} wide>
    <p class="quiet">Ordered ${dayName(order.at)}. ${status(order)}.</p>
    ${order.open ? html`<${Receive} order=${order} />` : html`
      <ul class="list">${order.lines.map((line) => html`<li class="list-row flat">
        <${Photo} of=${shop.variants[line.variant].photo} />
        <span>${shop.products[shop.variants[line.variant].product].name}<small>${variantName(shop.variants[line.variant])}</small></span>
        <span class="quiet">${line.got} arrived</span><b class="number">${format(line.got * line.cost)}</b></li>`)}</ul>`}
    ${order.owed > 0 && html`<${PayOrder} key=${order.owed} order=${order} />`}
  <//>`;
}

function Receive({ order }) {
  const { shop, act, say } = useShop();
  const [id, setId] = useState(crypto.randomUUID());
  const [got, setGot] = useState(order.lines.map((l) => l.qty - l.got));
  const [place, setPlace] = useState('store');
  const [freight, setFreight] = useState(0);
  async function save(last) {
    const lines = got.map((qty, index) => ({ index, qty }));
    if (!(await act(rules.receive, { order: order.id, lines, place, freight, last }, id))) return;
    say(`${many(sum(got), 'piece')} added to the ${place === 'store' ? 'storeroom' : 'shop'}.`);
    setGot(shop.orders[order.id].lines.map((l) => l.qty - l.got));
    setFreight(0);
    setId(crypto.randomUUID());
  }
  return html`
    <h3>What arrived?</h3>
    <ul class="list">${order.lines.map((line, i) => line.got < line.qty && html`<li class="list-row flat">
      <${Photo} of=${shop.variants[line.variant].photo} />
      <span>${shop.products[shop.variants[line.variant].product].name}<small>${variantName(shop.variants[line.variant])}, ${line.qty - line.got} expected</small></span>
      <${Stepper} value=${got[i]} max=${line.qty - line.got} label="Arrived" onChange=${(n) => setGot(got.map((old, j) => (i === j ? n : old)))} />
    </li>`)}</ul>
    <div class="two">
      <${Money} label="Transport, paid in cash" value=${freight} onInput=${setFreight} hint="It is added to what the clothes cost us." />
      <div class="field"><span>Put them in</span><${Pick} small label="Place" value=${place} onPick=${setPlace}
        options=${[['store', 'Storeroom'], ['shop', 'Shop floor']]} /></div>
    </div>
    <div class="row end">
      <button class="plain" onClick=${() => save(true)}>The rest is not coming</button>
      <button class="main" onClick=${() => save(false)}>Add to stock</button>
    </div>`;
}

function PayOrder({ order }) {
  const { act, say } = useShop();
  const [amount, setAmount] = useState(order.owed);
  const [from, setFrom] = useState('bank');
  const [id] = useState(crypto.randomUUID());
  const pay = async (event) => {
    event.preventDefault();
    if (await act(rules.paySupplier, { order: order.id, amount, from }, id)) say('Payment saved.');
  };
  return html`<form class="stack pay-order" onSubmit=${pay}>
    <h3>We owe <${Ks} of=${order.owed} /></h3>
    <div class="two"><${Money} label="Pay" value=${amount} onInput=${setAmount} />
      <${Select} label="From" value=${from} onChange=${setFrom} options=${['bank', 'kbz', 'wave', 'cash'].map((w) => [w, WAYS[w]])} /></div>
    <div class="row end"><button class="second">Save payment</button></div>
  </form>`;
}

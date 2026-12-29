import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { format, sum } from '../engine/money.js';
import { lowStock } from '../engine/reports.js';
import { stockOf } from '../engine/state.js';
import { dayName, Empty, Ks, many, Money, Photo, Pick, Select, Sheet, Stepper, Text, variantName } from './parts.js';
import { WAYS } from './receipt.js';
import { useDay, useShop } from './store.js';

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
    <div class="tools"><button class="main" onClick=${() => setOpen(Object.keys(shop.suppliers).length ? 'new' : 'first')}>New order</button>
      <button class="second" onClick=${() => setOpen('supplier')}>New supplier</button></div>
    <ul class="list">${orders.map((o) => html`<li key=${o.id}><button class="list-row" onClick=${() => setOpen(o.id)}>
      <span>${shop.suppliers[o.supplier].name}<small>${dayName(o.at)}, ${many(sum(o.lines, (l) => l.qty), 'piece')}</small></span>
      <span class="quiet">${status(o)}</span>
      <b><${Ks} of=${o.owed || o.total} /><small> ${o.owed ? 'left' : 'in all'}</small></b></button></li>`)}</ul>
    ${!orders.length && html`<${Empty} title="No orders yet">Start with the sizes that are running low.<//>`}
    ${open === 'new' && html`<${NewOrder} onClose=${() => setOpen(null)} />`}
    ${open === 'supplier' && html`<${NewSupplier} onClose=${() => setOpen(null)} />`}
    ${open === 'first' && html`<${NewSupplier} hint="Who do you buy from? The order comes next." onClose=${() => setOpen(null)} onSaved=${() => setOpen('new')} />`}
    ${order && html`<${Order} order=${order} onClose=${() => setOpen(null)} />`}`;
}

function NewSupplier({ hint, onClose, onSaved = onClose }) {
  const { act } = useShop();
  const [form, setForm] = useState({ id: crypto.randomUUID(), name: '', phone: '' });
  const save = async (event) => {
    event.preventDefault();
    if (await act(rules.supplier, form)) onSaved();
  };
  return html`<${Sheet} title="New supplier" onClose=${onClose}><form class="stack" onSubmit=${save}>
    ${hint && html`<p>${hint}</p>`}
    <${Text} label="Name" value=${form.name} onInput=${(name) => setForm({ ...form, name })} required />
    <${Text} label="Phone" value=${form.phone} onInput=${(phone) => setForm({ ...form, phone })} inputmode="tel" />
    <div class="row end"><button class="main">Save supplier</button></div></form><//>`;
}

// Empty when we never bought it. Someone has to type the cost, because zero would mean it was free.
const costNow = (shop, id) => (rules.knowsCost(shop, id) ? rules.supplierPrice(shop, id) : null);

function NewOrder({ onClose }) {
  const { shop, act, say } = useShop();
  const suppliers = Object.values(shop.suppliers);
  const [id] = useState(crypto.randomUUID());
  const [supplier, setSupplier] = useState(suppliers[0]?.id);
  const [product, setProduct] = useState('');
  // The order starts with what is running low, because that is why people open this page.
  const [lines, setLines] = useState(() => lowStock(shop).slice(0, 12).map(({ variant, left }) => ({
    variant: variant.id, qty: Math.max(1, 6 - left), cost: costNow(shop, variant.id),
  })));
  const change = (i, changes) => setLines(lines.map((l, j) => (i === j ? { ...l, ...changes } : l)).filter((l) => l.qty));
  const addProduct = (productId) => {
    const extra = Object.values(shop.variants)
      .filter((v) => v.product === productId && v.active && !lines.some((l) => l.variant === v.id))
      .map((v) => ({ variant: v.id, qty: 1, cost: costNow(shop, v.id) }));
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
        <${Stepper} value=${line.qty} onChange=${(qty) => change(i, { qty })} label=${`${shop.products[variant.product].name}, ${variantName(variant)}`} />
        <${Money} label="Cost each" blank=${null} value=${line.cost} onInput=${(cost) => change(i, { cost })} /></li>`;
    })}</ul>
    <p class="bill-total"><span>Order total</span><b><${Ks} of=${total} /></b></p>
    <div class="row end"><button class="main" disabled=${!lines.length} onClick=${save}>Save order</button></div>
  <//>`;
}

function Order({ order, onClose }) {
  const { shop } = useShop();
  // The forms start again after every save, here or in another window. So a second tap never sends the same thing twice.
  const [got, sent] = [sum(order.lines, (l) => l.got), sum(order.lines, (l) => l.sent)];
  // The whole debt is filled in when the order opens. After a payment the field is empty, so nobody pays the rest by accident.
  const [first] = useState(order.owed);
  const start = [first, order.total].includes(order.owed) ? order.owed : 0;
  return html`<${Sheet} title=${shop.suppliers[order.supplier].name} onClose=${onClose} wide>
    <p class="quiet">Ordered ${dayName(order.at)}. ${status(order)}.</p>
    ${order.open ? html`<${Receive} key=${`came ${got}`} order=${order} />` : html`
      <ul class="list">${order.lines.map((line) => html`<li class="list-row flat">
        <${Photo} of=${shop.variants[line.variant].photo} />
        <span>${shop.products[shop.variants[line.variant].product].name}<small>${variantName(shop.variants[line.variant])}</small></span>
        <span class="quiet">${line.got} arrived</span><b class="number">${format(line.got * line.cost)}</b></li>`)}</ul>`}
    ${order.owed > 0 && html`<${PayOrder} key=${`owed ${order.owed}`} order=${order} start=${start} />`}
    ${order.lines.some((l) => l.got > l.sent) && html`<${SendBack} key=${`back ${sent}`} order=${order} />`}
  <//>`;
}

function Receive({ order }) {
  const { shop, act, say, sure } = useShop();
  const [id] = useState(crypto.randomUUID());
  const [shown] = useState(sum(order.lines, (l) => l.got));
  // It starts at zero, so nobody saves pieces that are still on the way.
  const [got, setGot] = useState(order.lines.map(() => 0));
  const [place, setPlace] = useState('store');
  const [freight, setFreight] = useState(0);
  const day = useDay();
  const finish = async () => {
    const text = `${many(sum(order.lines, (l) => l.qty - l.got), 'piece')} from ${shop.suppliers[order.supplier].name} will not be expected any more. This cannot be undone.`;
    if (!(await sure('Finish this order?', text, 'Finish it'))) return;
    if (await act(rules.receive, { order: order.id, lines: [], place, last: true, shown, day }, id)) say('Order finished.');
  };
  async function save(event) {
    event.preventDefault();
    const lines = got.map((qty, index) => ({ index, qty }));
    if (!sum(got)) return say('Enter what arrived.', 'bad');
    const goods = sum(lines, (l) => l.qty * order.lines[l.index].cost);
    const text = `${many(sum(got), 'piece')} for ${format(goods)} Ks go into the ${place === 'store' ? 'storeroom' : 'shop'}. ${freight ? `${format(freight)} Ks for transport leaves the drawer. ` : ''}We will owe ${shop.suppliers[order.supplier].name} ${format(order.owed + goods)} Ks for this order. This cannot be undone.`;
    if (!(await sure('Did all of this arrive?', text, 'Add to stock'))) return;
    if (!(await act(rules.receive, { order: order.id, lines, place, freight, shown, day }, id))) return;
    say(`${many(sum(got), 'piece')} added to the ${place === 'store' ? 'storeroom' : 'shop'}.`);
  }
  // A form, so the browser stops at a transport amount that is typed wrong.
  return html`<form class="stack" onSubmit=${save}>
    <div class="row"><h3>What arrived?</h3>
      <button type="button" class="plain" onClick=${() => setGot(order.lines.map((l) => l.qty - l.got))}>Everything arrived</button></div>
    <ul class="list">${order.lines.map((line, i) => line.got < line.qty && html`<li class="list-row flat">
      <${Photo} of=${shop.variants[line.variant].photo} />
      <span>${shop.products[shop.variants[line.variant].product].name}<small>${variantName(shop.variants[line.variant])}, ${line.qty - line.got} expected</small></span>
      <${Stepper} value=${got[i]} max=${line.qty - line.got} label=${`arrived, ${shop.products[shop.variants[line.variant].product].name}, ${variantName(shop.variants[line.variant])}`} onChange=${(n) => setGot(got.map((old, j) => (i === j ? n : old)))} />
    </li>`)}</ul>
    <div class="two">
      <${Money} label="Transport, paid in cash" value=${freight} onInput=${setFreight} hint="It is added to what the clothes cost us." />
      <div class="field"><span>Put them in</span><${Pick} small label="Place" value=${place} onPick=${setPlace}
        options=${[['store', 'Storeroom'], ['shop', 'Shop floor']]} /></div>
    </div>
    <div class="row end">
      <button type="button" class="plain" onClick=${finish}>Nothing more is coming</button>
      <button class="main">Add to stock</button>
    </div></form>`;
}

function PayOrder({ order, start }) {
  const { shop, act, say, sure, allowed } = useShop();
  const pockets = rules.spendingPockets(shop);
  const [amount, setAmount] = useState(start);
  const [shown] = useState(order.owed);
  const [from, setFrom] = useState(allowed('money') ? 'bank' : 'cash');
  const [id] = useState(crypto.randomUUID());
  const day = useDay();
  const pay = async (event) => {
    event.preventDefault();
    const text = `${format(amount)} Ks to ${shop.suppliers[order.supplier].name} from ${WAYS[from]}. This cannot be undone.`;
    if (!(await sure('Save this payment?', text, 'Save payment'))) return;
    if (await act(rules.paySupplier, { order: order.id, amount, from, shown, day }, id)) say('Payment saved.');
  };
  return html`<form class="stack pay-order" onSubmit=${pay}>
    <h3>We owe <${Ks} of=${order.owed} /></h3>
    <div class="two"><${Money} label="Pay" value=${amount} onInput=${setAmount} />
      <${Select} label="From" value=${from} onChange=${setFrom} options=${pockets.map((w) => [w, WAYS[w]])} /></div>
    ${from !== 'cash' && !allowed('money') && html`<p class="quiet">Money from the bank or a wallet needs the owner’s PIN.</p>`}
    <div class="row end"><button class="second" disabled=${!amount}>Save payment</button></div>
  </form>`;
}

function SendBack({ order }) {
  const { shop, act, say, sure } = useShop();
  const lines = order.lines.map((line, index) => ({ ...line, index })).filter((l) => l.got > l.sent);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(lines[0].index);
  const [place, setPlace] = useState('bad');
  const [qty, setQty] = useState(1);
  const [credit, setCredit] = useState(null);
  const [refundTo, setRefundTo] = useState('');
  // The debt that is on the screen now. A payment in another window can turn a smaller debt into money back.
  const { owed } = order;
  const [id] = useState(crypto.randomUUID());
  const day = useDay();
  const line = order.lines[index];
  const worth = credit ?? line.cost * qty;
  const have = stockOf(shop, line.variant);
  const nameOf = (variant) => `${shop.products[shop.variants[variant].product].name}, ${variantName(shop.variants[variant])}`;
  const refund = Math.max(0, worth - owed);
  const save = async (event) => {
    event.preventDefault();
    if (refund && !refundTo) return say('Choose where the money comes back.', 'bad');
    const text = `${many(qty, 'piece')} of ${nameOf(line.variant)} to ${shop.suppliers[order.supplier].name}, for ${format(worth)} Ks. ${refund ? `${format(refund)} Ks comes back into ${WAYS[refundTo]}.` : `We will owe ${format(owed - worth)} Ks.`} This cannot be undone.`;
    if (!(await sure('Send back?', text, 'Send back'))) return;
    if (!(await act(rules.sendBack, { order: order.id, index, place, qty, credit: worth, refundTo: refund ? refundTo : 'cash', shown: owed, day }, id))) return;
    say('Sent back. The debt and the stock are corrected.');
  };
  if (!open) return html`<div class="row"><button class="plain" onClick=${() => setOpen(true)}>Send pieces back to the supplier</button></div>`;
  return html`<form class="stack pay-order" onSubmit=${save}>
    <h3>Send back</h3>
    <${Select} label="Which piece" value=${String(index)} onChange=${(i) => { setIndex(Number(i)); setQty(1); setCredit(null); }} options=${lines.map((l) => [String(l.index), nameOf(l.variant)])} />
    <${Pick} small label="From" value=${place} onPick=${setPlace}
      options=${[['bad', `Damaged, ${have.bad}`], ['store', `Storeroom, ${have.store}`], ['shop', `Shop floor, ${have.shop}`]]} />
    <div class="two"><div class="field"><span>Pieces</span><${Stepper} value=${qty} min=${1} max=${line.got - line.sent} onChange=${(n) => { setQty(n); setCredit(null); }} label=${nameOf(line.variant)} /></div>
      <${Money} label="They give us back" value=${worth} onInput=${setCredit} hint=${`Not more than the ${format(line.cost * qty)} Ks they cost.`} /></div>
    ${refund > 0 && html`<${Select} label=${`We already paid. ${format(refund)} Ks comes back into`} value=${refundTo} onChange=${setRefundTo}
      options=${[['', 'Choose'], ...rules.spendingPockets(shop).map((w) => [w, WAYS[w]])]} />`}
    <div class="row end"><button type="button" class="plain" onClick=${() => setOpen(false)}>Not now</button>
      <button class="second" disabled=${have[place] < qty}>${have[place] < qty ? 'None there' : 'Send back'}</button></div>
  </form>`;
}

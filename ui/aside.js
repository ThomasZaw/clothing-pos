import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { format } from '../engine/money.js';
import { Field, Icon, Ks, Money, Pick, Sheet } from './parts.js';
import { Slip, WAYS } from './receipt.js';
import { newCart, useDay, useShop } from './store.js';

const WEEK = 7 * 24 * 60 * 60 * 1000;
const dateText = (at) => new Date(at).toLocaleDateString('en-CA');

// The customer pays a part now. The piece waits for them, and nobody else can buy it.
export function SetAside({ total, onClose }) {
  const { shop, cart, setCart, act, say } = useShop();
  const [amount, setAmount] = useState(Math.ceil(total / 5 / 1000) * 1000);
  const [way, setWay] = useState(shop.settings.ways[0]);
  const [until, setUntil] = useState(dateText(Date.now() + 2 * WEEK));
  const [doneId, setDoneId] = useState(null);
  const day = useDay();
  const customer = shop.customers[cart.customer];

  async function save(event) {
    event.preventDefault();
    // The whole last day counts.
    const collectBy = new Date(`${until}T23:59:59`).getTime();
    const { customer: who, lines, off, bill } = cart;
    if (!(await act(rules.aside, { customer: who, lines, off, bill, payments: [{ way, amount }], collectBy, shown: total, day }, cart.id))) return;
    setDoneId(cart.id);
    setCart(newCart());
    say(`Kept for ${customer.name}.`);
  }
  const done = shop.asides[doneId];
  if (done) {
    return html`<${Sheet} title=${`Set aside, ${done.no}`} onClose=${onClose}>
      <p>Write ${done.no} on the bag, and give this paper to the customer.</p>
      <${Slip} shop=${shop} item=${done} />
      <div class="row end"><button class="second" onClick=${() => print()}><${Icon} name="print" /> Print</button>
        <button class="main" onClick=${onClose}>Done</button></div><//>`;
  }
  if (!customer) {
    return html`<${Sheet} title="Set aside" onClose=${onClose}>
      <p>Add the customer to this bill first, so we know who to call.</p>
      <div class="row end"><button class="main" onClick=${onClose}>Back to the bill</button></div>
    <//>`;
  }
  return html`<${Sheet} title=${`Set aside for ${customer.name}`} onClose=${onClose}>
    <form class="stack" onSubmit=${save}>
      <${Money} label="Pays now" value=${amount} onInput=${setAmount} hint=${`${format(Math.max(0, total - amount))} Ks to pay later.`} />
      <${Pick} label="How" value=${way} onPick=${setWay} options=${shop.settings.ways.map((w) => [w, WAYS[w]])} />
      <${Field} label="Collect by, the last day"><input type="date" value=${until} min=${dateText(Date.now())} onInput=${(e) => setUntil(e.target.value)} required /><//>
      <div class="row end"><button class="main">Take <${Ks} of=${amount} /></button></div>
    </form>
  <//>`;
}

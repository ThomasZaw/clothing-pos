import { html, render, useEffect, useState } from '../vendor/preact-htm.js';
import { openShop } from '../engine/log.js';
import { typedMoney } from '../engine/money.js';
import { NotAllowed, returnWords } from '../engine/rules.js';
import { COLOURS, photoOf } from '../shops/garments.js';
import { needsName, newShop, sizesOf } from '../shops/new.js';
import { ColoursAndSizes, LOOKS, ROUNDING } from './item.js';
import { Money, Photo, Pick, Select, Text } from './parts.js';
import { WAYS } from './receipt.js';

const OPEN = 'till.html?shop=mine';
const newItem = () => ({ key: crypto.randomUUID(), name: '', group: '', garment: 'tee', colours: [], sizes: 'S, M, L', price: 0, cost: null, pieces: {} });
const HOLDS = { cash: 'Notes in the drawer now', kbz: 'In KBZPay now', wave: 'In WavePay now' };

function Start({ log }) {
  const [form, setForm] = useState({
    name: '', phone: '', address: '', owner: '', pin: '', again: '', look: 'paper',
    tax: 0, cashStep: 50, ways: ['cash'], refunds: 'exchange', exchangeDays: 7, money: {}, items: [newItem()],
  });
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const change = (changes) => {
    setProblem('');
    setForm({ ...form, ...changes });
  };
  const set = (key) => (value) => change({ [key]: value });
  const number = (key) => (value) => change({ [key]: Math.max(0, Math.floor(Number(value)) || 0) });
  // Always in the same order, so cash stays the first button on the Pay screen.
  const flip = (way) => change({ ways: Object.keys(WAYS).filter((w) => (w === way) !== form.ways.includes(w)) });
  const setItem = (key, changes) => change({ items: form.items.map((i) => (i.key === key ? { ...i, ...changes } : i)) });
  useEffect(() => void (document.documentElement.dataset.look = form.look), [form.look]);

  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      if (form.pin !== form.again) throw new NotAllowed('The two PINs are not the same.');
      // false: another window was faster. Then that shop is the one to open.
      await log.begin(newShop(form));
      location.href = OPEN;
    } catch (error) {
      if (!(error instanceof NotAllowed)) console.error(error);
      setProblem(error instanceof NotAllowed ? error.message : 'The shop could not be saved. Check the free space on this computer.');
      setBusy(false);
    }
  }

  return html`<form class="start" onSubmit=${save}>
    <header class="start-top"><h1>Start your own shop</h1>
      <p>It starts empty. No sample sales, no sample money, only what you write here. You can change almost everything later in Setup.</p>
      <p class="quiet">The records stay in this browser, on this computer. Save a backup file every evening.</p></header>

    <fieldset><legend>The shop</legend>
      <div class="two"><${Text} label="Shop name" value=${form.name} onInput=${set('name')} required />
        <${Text} label="Phone" type="tel" value=${form.phone} onInput=${set('phone')} /></div>
      <${Text} label="Address" value=${form.address} onInput=${set('address')} />
      <div class="field"><span>How it looks</span><${Pick} label="Look" value=${form.look} onPick=${set('look')} options=${LOOKS} /></div>
    </fieldset>

    <fieldset><legend>The owner</legend>
      <${Text} label="Your name" value=${form.owner} onInput=${set('owner')} required />
      <div class="two">
        <${Text} label="PIN, 4 numbers" type="password" inputmode="numeric" maxlength="4" value=${form.pin} onInput=${set('pin')} required hint="You need it every time you open the till." />
        <${Text} label="The same PIN again" type="password" inputmode="numeric" maxlength="4" value=${form.again} onInput=${set('again')} required /></div>
      <p class="quiet">Add managers and cashiers later in Setup, each with their own PIN.</p>
    </fieldset>

    <fieldset><legend>Rules</legend>
      <div class="field"><span>Payments you take</span><div class="pick small">
        ${Object.keys(HOLDS).concat('card').map((w) => html`<button type="button" aria-pressed=${form.ways.includes(w)} onClick=${() => flip(w)}>${WAYS[w]}</button>`)}</div></div>
      <div class="two"><${Text} label="Tax inside the price, %" type="number" min="0" max="50" value=${form.tax} onInput=${number('tax')} />
        <${Select} label="Round cash down to" value=${String(form.cashStep)} onChange=${number('cashStep')} options=${ROUNDING} /></div>
      <div class="two"><div class="field"><span>When something comes back</span><${Pick} small label="Returns" value=${form.refunds} onPick=${set('refunds')}
          options=${[['money', 'Money back'], ['exchange', 'Exchange only']]} /></div>
        <${Text} label="Within how many days" type="number" min="0" value=${form.exchangeDays} onInput=${number('exchangeDays')} /></div>
      <p class="quiet">On the receipt: ${returnWords(form)}</p>
    </fieldset>

    <fieldset><legend>The money you have today</legend>
      <div class="two">${[...Object.entries(HOLDS).filter(([way]) => way === 'cash' || form.ways.includes(way)), ['bank', 'In the bank now']].map(([way, label]) => html`
        <${Money} key=${way} label=${label} value=${form.money[way]} onInput=${(amount) => change({ money: { ...form.money, [way]: amount } })} />`)}</div>
      <p class="quiet">Only money that belongs to the shop. Leave a field empty if there is none.</p>
    </fieldset>

    <fieldset><legend>The first clothes</legend>
      <p class="quiet">One or two are enough to begin. Add the rest later in Setup, under Items, then count them in Stock.</p>
      ${form.items.map((item) => html`<${NewItem} key=${item.key} item=${item} onChange=${(changes) => setItem(item.key, changes)}
        onRemove=${() => change({ items: form.items.filter((i) => i !== item) })} />`)}
      <div class="row"><button type="button" class="second" onClick=${() => change({ items: [...form.items, newItem()] })}>${form.items.length ? 'Add another item' : 'Add an item'}</button></div>
    </fieldset>

    <p class="alert" role="alert">${problem}</p>
    <button class="main big" disabled=${busy}>Open the shop</button>
  </form>`;
}

function NewItem({ item, onChange, onRemove }) {
  const sizes = sizesOf(item.sizes);
  const piece = (key) => (event) => onChange({ pieces: { ...item.pieces, [key]: Math.min(9999, typedMoney(event.target.value)) } });
  return html`<div class="new-item">
    <div class="two"><${Text} label="Name" value=${item.name} onInput=${(name) => onChange({ name })} required=${needsName(item)} />
      <${Text} label="Group" value=${item.group} onInput=${(group) => onChange({ group })} hint="For example: Tops, Bottoms." /></div>
    <${ColoursAndSizes} value=${item} onChange=${onChange} />
    <div class="two"><${Money} label="Selling price" value=${item.price} onInput=${(price) => onChange({ price })} />
      <${Money} label="What one cost you" blank=${null} value=${item.cost} onInput=${(cost) => onChange({ cost })} hint="Without it, the profit would be wrong." /></div>
    ${item.colours.length > 0 && sizes.length > 0 && html`<div class="scroll"><table class="matrix">
      <caption class="hidden">Pieces in the shop</caption>
      <thead><tr><th scope="col">Pieces now</th>${sizes.map((size) => html`<th scope="col">${size}</th>`)}</tr></thead>
      <tbody>${item.colours.map((colour) => html`<tr key=${colour}><th scope="row"><${Photo} of=${photoOf(item.garment, colour)} />${COLOURS[colour][0]}</th>
        ${sizes.map((size) => html`<td key=${size}><input inputmode="numeric" aria-label=${`${COLOURS[colour][0]}, ${size}`} placeholder="0"
          value=${item.pieces[`${colour} ${size}`] || ''} onInput=${piece(`${colour} ${size}`)} /></td>`)}</tr>`)}</tbody></table></div>
      <p class="quiet">These start on the shop floor. If some are in a storeroom, move them after opening, in Stock.</p>`}
    <div class="row"><button type="button" class="plain" onClick=${onRemove}>Take this item off</button></div>
  </div>`;
}

const Ready = ({ shop }) => html`<main class="start"><header class="start-top"><h1>${shop.settings.name}</h1>
  <p>Your shop is already on this computer. To start again from zero, save a backup first, then clear this site in the browser settings.</p></header>
  <div class="row"><a class="main big" href=${OPEN}>Open the shop</a></div></main>`;

async function start() {
  const root = document.querySelector('#app');
  try {
    const log = await openShop('zx-pos-mine', () => location.reload());
    const draw = () => {
      if (!log.isEmpty()) document.documentElement.dataset.look = log.shop.settings.look;
      render(log.isEmpty() ? html`<${Start} log=${log} />` : html`<${Ready} shop=${log.shop} />`, root);
    };
    log.listen(draw);
    draw();
  } catch (error) {
    console.error(error);
    root.textContent = 'This browser did not let the page save anything. Close other tabs of this page and load it again.';
  }
  navigator.serviceWorker?.register('offline.js');
}
start();

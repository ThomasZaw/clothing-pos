import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { format, plainDigits, sum } from '../engine/money.js';
import { readBackup, toBackup } from '../engine/log.js';
import { sinceBackup } from '../engine/reports.js';
import { balance, stockOf } from '../engine/state.js';
import { SHOPS } from '../shops/index.js';
import { variantsOf } from '../shops/new.js';
import { sampleRecords } from '../shops/sample.js';
import { ColoursAndSizes, LOOKS, ROUNDING } from './item.js';
import { clock, cx, fullDate, Ks, many, Money, Photo, Pick, Select, Sheet, Text } from './parts.js';
import { WAYS } from './receipt.js';
import { startOver, useShop } from './store.js';

const VIEWS = [['shop', 'Shop'], ['items', 'Items'], ['staff', 'Staff'], ['data', 'Backup']];

export function Setup() {
  const { allowed } = useShop();
  const [view, setView] = useState('shop');
  if (!allowed('setup')) {
    return html`<div class="page"><header class="page-top"><h1>Setup</h1></header>
      <p>Only the owner can change the shop. Lock the screen and sign in with the owner’s PIN.</p></div>`;
  }
  const View = { shop: ShopDetails, items: Items, staff: Staff, data: Data }[view];
  return html`<div class="page">
    <header class="page-top"><h1>Setup</h1><${Pick} label="Setup" value=${view} onPick=${setView} options=${VIEWS} /></header>
    <${View} />
  </div>`;
}

function ShopDetails() {
  const { shop, act, say } = useShop();
  const { settings } = shop;
  // A shop from before the return setting: what its receipt promised is already chosen here.
  const [form, setForm] = useState({ ...settings, refunds: rules.givesMoneyBack(settings) ? 'money' : 'exchange' });
  // Only what was changed here is saved. Another window may have changed the rest.
  const [first, setFirst] = useState({ ...settings });
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  const number = (key) => (value) => set(key)(Math.max(0, Math.floor(Number(value)) || 0));
  const flip = (way) => set('ways')(form.ways.includes(way) ? form.ways.filter((w) => w !== way) : [...form.ways, way]);
  const setLevel = (i, change) => set('levels')(form.levels.map((l, j) => (i === j ? { ...l, ...change } : l)));

  const save = async (event) => {
    event.preventDefault();
    // A level without a name is one the owner took away.
    const now = { ...form, levels: form.levels.filter((l) => l.name.trim()) };
    const changed = Object.entries(now).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(first[key]));
    if (changed.length && !(await act(rules.settings, { ...Object.fromEntries(changed), was: first }))) return;
    setFirst({ ...settings });
    setForm({ ...settings });
    say('Saved.');
  };
  // A new look is safe to try at once. Nothing else changes.
  const tryLook = async (look) => {
    setForm({ ...form, look });
    setFirst({ ...first, look });
    await act(rules.settings, { look });
  };
  return html`<form class="stack narrow" onSubmit=${save}>
    <h3>How it looks</h3>
    <${Pick} label="Look" value=${settings.look} onPick=${tryLook} options=${LOOKS} />
    <h3>On the receipt</h3>
    <div class="two"><${Text} label="Shop name" value=${form.name} onInput=${set('name')} required />
      <${Text} label="Phone" value=${form.phone} onInput=${set('phone')} /></div>
    <${Text} label="Address" value=${form.address} onInput=${set('address')} />
    <${Text} label="Last line" value=${form.thanks} onInput=${set('thanks')} hint="A kind word. The return rule prints by itself, above this line." />
    <h3>Rules</h3>
    <div class="two">
      <${Text} label="Discount without a manager, %" type="number" value=${form.discountLimit} onInput=${number('discountLimit')} />
      <${Text} label="Warn when this many are left" type="number" value=${form.lowAt} onInput=${number('lowAt')} />
      <${Text} label="Tax inside the price, %" type="number" value=${form.tax} onInput=${number('tax')} />
      <${Select} label="Round cash down to" value=${String(form.cashStep)} onChange=${number('cashStep')}
        options=${ROUNDING} />
    </div>
    <div class="field"><span>Payments we take</span><div class="pick small">
      ${['cash', 'kbz', 'wave', 'card'].map((w) => html`<button type="button" aria-pressed=${form.ways.includes(w)} onClick=${() => flip(w)}>${WAYS[w]}</button>`)}
    </div></div>
    <h3>When something comes back</h3>
    <div class="two"><div class="field"><span>The customer can get</span><${Pick} small label="Returns" value=${form.refunds} onPick=${set('refunds')}
        options=${[['money', 'Money back'], ['exchange', 'Exchange only']]} /></div>
      <${Text} label="Within how many days" type="number" value=${form.exchangeDays} onInput=${number('exchangeDays')} /></div>
    <p class="quiet">On the receipt: ${rules.returnWords(form)}</p>
    <h3>Member levels</h3>
    ${form.levels.map((level, i) => html`<div class="three">
      <${Text} label="Name" value=${level.name} onInput=${(name) => setLevel(i, { name })} />
      <${Money} label="After spending" value=${level.from} onInput=${(from) => setLevel(i, { from })} />
      <${Text} label="Discount, %" type="number" value=${level.percent} onInput=${(p) => setLevel(i, { percent: Math.min(100, Math.max(0, Math.floor(p))) })} />
    </div>`)}
    <div class="row"><button type="button" class="second" onClick=${() => set('levels')([...form.levels, { name: '', from: 0, percent: 0 }])}>Add a level</button><span class="quiet">Empty a name to take that level away.</span></div>
    <div class="row end"><button class="main">Save changes</button></div>
  </form>`;
}

function Items() {
  const { shop } = useShop();
  const [open, setOpen] = useState(null);
  const products = Object.values(shop.products);
  const photo = (id) => Object.values(shop.variants).find((v) => v.product === id).photo;
  return html`
    <div class="tools"><button class="main" onClick=${() => setOpen('new')}>New item</button></div>
    <ul class="list">${products.map((p) => html`<li key=${p.id}><button class="list-row" onClick=${() => setOpen(p)}>
      <${Photo} of=${photo(p.id)} /><span class=${cx(!p.active && 'quiet')}>${p.name}<small>${p.active ? p.group : 'Hidden'}</small></span>
      <b>${p.salePrice ? html`<span class="quiet">on sale </span>` : ''}<${Ks} of=${p.salePrice || p.price} /></b></button></li>`)}</ul>
    ${open && html`<${ItemForm} item=${open === 'new' ? null : open} onClose=${() => setOpen(null)} />`}`;
}

// New items use one of the sample photos, and get a barcode for every size.
function ItemForm({ item, onClose }) {
  const { shop, act, say } = useShop();
  const own = Object.values(shop.variants).filter((v) => v.product === item?.id);
  const [id] = useState(item?.id ?? crypto.randomUUID().slice(0, 8));
  const [form, setForm] = useState(item ?? { name: '', group: '', price: 0, salePrice: 0, active: true });
  const [kind, setKind] = useState({ garment: 'tee', colours: [], sizes: 'S, M, L, XL' });
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  const groups = [...new Set(Object.values(shop.products).map((p) => p.group))];

  const save = async (event) => {
    event.preventDefault();
    if (!(await act(rules.product, { ...form, id, was: item ?? undefined, variants: item ? own : variantsOf(shop, { id, ...kind }) }))) return;
    say(item ? 'Saved.' : 'Added. Order or count it to put pieces in stock.');
    onClose();
  };
  return html`<${Sheet} title=${item ? item.name : 'New item'} onClose=${onClose}><form class="stack" onSubmit=${save}>
    <${Text} label="Name" value=${form.name} onInput=${set('name')} required />
    <${Text} label="Group" value=${form.group} onInput=${set('group')} list="groups" required />
    <datalist id="groups">${groups.map((g) => html`<option value=${g} />`)}</datalist>
    <div class="two"><${Money} label="Price" value=${form.price} onInput=${set('price')} />
      <${Money} label="Sale price" value=${form.salePrice} onInput=${set('salePrice')} hint="Leave empty for no sale." /></div>
    ${!item && html`<${ColoursAndSizes} value=${kind} onChange=${(changes) => setKind({ ...kind, ...changes })} />`}
    ${item && html`<label class="check"><input type="checkbox" checked=${form.active} onChange=${(e) => set('active')(e.target.checked)} /> Show it on the Sell screen</label>`}
    <div class="row end"><button class="main">Save item</button></div></form><//>`;
}

const ROLES = [['cashier', 'Cashier'], ['manager', 'Manager'], ['owner', 'Owner']];
function Staff() {
  const { shop, act, say } = useShop();
  const [form, setForm] = useState(null);
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  const save = async (event) => {
    event.preventDefault();
    if (!(await act(rules.staff, form))) return;
    say('Saved.');
    setForm(null);
  };
  return html`<div class="tools"><button class="main" onClick=${() => setForm({ id: crypto.randomUUID(), name: '', role: 'cashier', pin: '', active: true })}>New person</button></div>
    <ul class="list">${Object.values(shop.staff).map((s) => html`<li key=${s.id}><button class="list-row" onClick=${() => setForm({ ...s, was: s })}>
      <span>${s.name}<small>${s.active ? '' : 'Cannot sign in'}</small></span><span class="quiet">${ROLES.find(([r]) => r === s.role)[1]}</span></button></li>`)}</ul>
    ${form && html`<${Sheet} title=${form.name || 'New person'} onClose=${() => setForm(null)}><form class="stack" onSubmit=${save}>
      <${Text} label="Name" value=${form.name} onInput=${set('name')} required />
      <${Pick} label="Role" value=${form.role} onPick=${set('role')} options=${ROLES} />
      <${Text} label="PIN, 4 numbers" value=${form.pin} onInput=${(v) => set('pin')(plainDigits(v).slice(0, 4))} inputmode="numeric" />
      <label class="check"><input type="checkbox" checked=${form.active} onChange=${(e) => set('active')(e.target.checked)} /> Can sign in</label>
      <div class="row end"><button class="main">Save person</button></div></form><//>`}`;
}

// The owner has to see what comes and what goes before saying yes.
function aboutBackup(file, { records, shop, isWhole }, here) {
  const { at } = records.at(-1);
  const receipt = [...shop.sales.values()].at(-1);
  const newer = [...here.sales.values()].filter((s) => s.at > at).length;
  const pieces = sum(Object.keys(shop.stock), (id) => stockOf(shop, id).all);
  const wallets = sum(['kbz', 'wave', 'card', 'bank'], (id) => balance(shop, id));
  return [
    `“${file}” is from ${shop.settings.name}. Its last record is from ${fullDate(at)}, ${clock(at)}.`,
    receipt ? `The last receipt is ${receipt.no}, from ${fullDate(receipt.at)}.` : 'It has no receipts.',
    `It has ${many(pieces, 'piece')} in stock, ${format(balance(shop, 'cash'))} Ks in the drawer, and ${format(wallets)} Ks in the wallets and the bank.`,
    isWhole === null && 'This file comes from an older version. I cannot see if its end is missing, so look at these numbers well.',
    `Everything here will be replaced with it.${newer ? ` ${many(newer, 'receipt')} here ${newer === 1 ? 'is' : 'are'} newer than the file, and will be lost.` : ''}`,
  ].filter(Boolean);
}

function Data() {
  const { shop, log, name, act, say } = useShop();
  const [waiting, setWaiting] = useState(null);

  async function save() {
    const records = await log.exportRecords();
    const text = toBackup(records);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    link.download = `${name}-${new Date().toLocaleDateString('en-CA')}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    await act(rules.backup, { records: records.length });
  }
  async function read(event) {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    try {
      const backup = readBackup(await file.text());
      setWaiting({ title: 'Replace everything?', records: backup.records, seen: log.last, text: aboutBackup(file.name, backup, shop) });
    } catch (error) {
      say(error.message, 'bad');
    }
  }
  const sample = () => setWaiting({ title: 'Start again?', seen: log.last, records: sampleRecords(SHOPS[name]), text: ['Everything you did here will be replaced with fresh sample data.'] });
  const since = sinceBackup(shop);
  async function replace() {
    try {
      await log.replaceWith(waiting.records, waiting.seen);
    } catch (error) {
      console.error(error);
      setWaiting(null);
      return say(error instanceof rules.NotAllowed ? error.message : 'This could not be opened. Nothing was changed.', 'bad');
    }
    startOver(name);
  }
  return html`<div class="stack narrow">
    <p>${shop.seen.size.toLocaleString('en')} records live in this browser, and nowhere else. ${shop.backupAt ? `Last backup asked for: ${fullDate(shop.backupAt)}. Look in your downloads to be sure the file is there.${since === null ? '' : ` ${many(since, 'record')} came after it.`}` : 'There is no backup yet.'}</p>
    <div class="row"><button class="main" onClick=${save}>Save a backup</button>
      <label class="second file">Open a backup<input type="file" accept="application/json" onChange=${read} /></label></div>
    <p class="quiet">Keep the file on another device. It holds customer names and phone numbers, so keep it private.</p>
    ${SHOPS[name] && html`<h3>Sample shop</h3><p>Try anything you like. You can always start again.</p>
      <div class="row"><button class="second" onClick=${sample}>Start again with the sample</button></div>`}
    ${waiting && html`<${Sheet} title=${waiting.title} onClose=${() => setWaiting(null)}>${waiting.text.map((line) => html`<p>${line}</p>`)}
      <div class="row end"><button class="plain" onClick=${() => setWaiting(null)}>Keep what I have</button>
        <button class="main" onClick=${replace}>Replace it</button></div><//>`}
  </div>`;
}

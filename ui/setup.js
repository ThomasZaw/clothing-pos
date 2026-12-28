import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { format, plainDigits } from '../engine/money.js';
import { fromBackup, toBackup } from '../engine/log.js';
import { variantId } from '../engine/state.js';
import { COLOURS, GARMENTS, photoOf } from '../shops/garments.js';
import { SHOPS } from '../shops/index.js';
import { sampleRecords } from '../shops/sample.js';
import { cx, fullDate, Ks, Money, Photo, Pick, Select, Sheet, Text } from './parts.js';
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

const LOOKS = [['paper', 'Paper'], ['rail', 'Rail'], ['tiles', 'Tiles'], ['cloth', 'Silk house'], ['scan', 'Fast counter']];

function ShopDetails() {
  const { shop, act, say } = useShop();
  const { settings } = shop;
  const [form, setForm] = useState(settings);
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  const number = (key) => (value) => set(key)(Math.max(0, Math.floor(Number(value)) || 0));
  const flip = (way) => set('ways')(form.ways.includes(way) ? form.ways.filter((w) => w !== way) : [...form.ways, way]);
  const setLevel = (i, change) => set('levels')(form.levels.map((l, j) => (i === j ? { ...l, ...change } : l)));

  const save = async (event) => {
    event.preventDefault();
    if (await act(rules.settings, form)) say('Saved.');
  };
  // A new look is safe to try at once. Nothing else changes.
  const tryLook = async (look) => {
    setForm({ ...form, look });
    await act(rules.settings, { look });
  };
  return html`<form class="stack narrow" onSubmit=${save}>
    <h3>How it looks</h3>
    <${Pick} label="Look" value=${settings.look} onPick=${tryLook} options=${LOOKS} />
    <h3>On the receipt</h3>
    <div class="two"><${Text} label="Shop name" value=${form.name} onInput=${set('name')} required />
      <${Text} label="Phone" value=${form.phone} onInput=${set('phone')} /></div>
    <${Text} label="Address" value=${form.address} onInput=${set('address')} />
    <${Text} label="Last line" value=${form.thanks} onInput=${set('thanks')} />
    <h3>Rules</h3>
    <div class="two">
      <${Text} label="Discount without a manager, %" type="number" value=${form.discountLimit} onInput=${number('discountLimit')} />
      <${Text} label="Days to exchange" type="number" value=${form.exchangeDays} onInput=${number('exchangeDays')} />
      <${Text} label="Warn when this many are left" type="number" value=${form.lowAt} onInput=${number('lowAt')} />
      <${Text} label="Tax inside the price, %" type="number" value=${form.tax} onInput=${number('tax')} />
      <${Select} label="Round cash down to" value=${String(form.cashStep)} onChange=${number('cashStep')}
        options=${[['1', 'No rounding'], ['50', '50 Ks'], ['100', '100 Ks']]} />
    </div>
    <div class="field"><span>Payments we take</span><div class="pick small">
      ${['cash', 'kbz', 'wave', 'card'].map((w) => html`<button type="button" aria-pressed=${form.ways.includes(w)} onClick=${() => flip(w)}>${WAYS[w]}</button>`)}
    </div></div>
    <h3>Member levels</h3>
    ${form.levels.map((level, i) => html`<div class="three">
      <${Text} label="Name" value=${level.name} onInput=${(name) => setLevel(i, { name })} />
      <${Money} label="After spending" value=${level.from} onInput=${(from) => setLevel(i, { from })} />
      <${Text} label="Discount, %" type="number" value=${level.percent} onInput=${(p) => setLevel(i, { percent: Math.min(100, Math.max(0, Math.floor(p))) })} />
    </div>`)}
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
  const [garment, setGarment] = useState('tee');
  const [sizes, setSizes] = useState('S, M, L, XL');
  const [picked, setPicked] = useState([]);
  const set = (key) => (value) => setForm({ ...form, [key]: value });
  const groups = [...new Set(Object.values(shop.products).map((p) => p.group))];
  const colours = GARMENTS[garment].colours;

  function newVariants() {
    const names = [...new Set(sizes.split(',').map((s) => s.trim()).filter(Boolean))];
    const start = Object.values(shop.variants).reduce((top, v) => Math.max(top, Number(v.code) || 0), 2100000);
    return picked.flatMap((colour, c) => names.map((size, s) => ({
      id: variantId(id, colour, size), colour, size, active: true, photo: photoOf(garment, colour),
      colourName: COLOURS[colour][0], hex: COLOURS[colour][1], code: String(start + 1 + c * names.length + s),
    })));
  }
  const save = async (event) => {
    event.preventDefault();
    if (!(await act(rules.product, { ...form, id, variants: item ? own : newVariants() }))) return;
    say(item ? 'Saved.' : 'Added. Order or count it to put pieces in stock.');
    onClose();
  };
  return html`<${Sheet} title=${item ? item.name : 'New item'} onClose=${onClose}><form class="stack" onSubmit=${save}>
    <${Text} label="Name" value=${form.name} onInput=${set('name')} required />
    <${Text} label="Group" value=${form.group} onInput=${set('group')} list="groups" required />
    <datalist id="groups">${groups.map((g) => html`<option value=${g} />`)}</datalist>
    <div class="two"><${Money} label="Price" value=${form.price} onInput=${set('price')} />
      <${Money} label="Sale price" value=${form.salePrice} onInput=${set('salePrice')} hint="Leave empty for no sale." /></div>
    ${!item && html`
      <${Select} label="Photo" value=${garment} onChange=${(g) => { setGarment(g); setPicked([]); }} options=${Object.keys(GARMENTS).map((g) => [g, g[0].toUpperCase() + g.slice(1)])} />
      <div class="colours" role="group" aria-label="Colours">${colours.map((c) => html`<button type="button" aria-pressed=${picked.includes(c)}
        onClick=${() => setPicked(picked.includes(c) ? picked.filter((x) => x !== c) : [...picked, c])}><${Photo} of=${photoOf(garment, c)} /><span>${COLOURS[c][0]}</span></button>`)}</div>
      <${Text} label="Sizes" value=${sizes} onInput=${setSizes} hint="Put a comma between them." />`}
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
    <ul class="list">${Object.values(shop.staff).map((s) => html`<li key=${s.id}><button class="list-row" onClick=${() => setForm(s)}>
      <span>${s.name}<small>${s.active ? '' : 'Cannot sign in'}</small></span><span class="quiet">${ROLES.find(([r]) => r === s.role)[1]}</span></button></li>`)}</ul>
    ${form && html`<${Sheet} title=${form.name || 'New person'} onClose=${() => setForm(null)}><form class="stack" onSubmit=${save}>
      <${Text} label="Name" value=${form.name} onInput=${set('name')} required />
      <${Pick} label="Role" value=${form.role} onPick=${set('role')} options=${ROLES} />
      <${Text} label="PIN, 4 numbers" value=${form.pin} onInput=${(v) => set('pin')(plainDigits(v).slice(0, 4))} inputmode="numeric" />
      <label class="check"><input type="checkbox" checked=${form.active} onChange=${(e) => set('active')(e.target.checked)} /> Can sign in</label>
      <div class="row end"><button class="main">Save person</button></div></form><//>`}`;
}

function Data() {
  const { shop, log, name, act, say } = useShop();
  const [waiting, setWaiting] = useState(null);

  async function save() {
    const text = toBackup(await log.exportRecords());
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    link.download = `${name}-${new Date().toLocaleDateString('en-CA')}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    await act(rules.backup);
  }
  async function read(event) {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    try {
      const records = fromBackup(await file.text());
      const about = `“${file.name}” is complete. It has ${format(records.length)} records, the last from ${fullDate(records.at(-1).at)}.`;
      setWaiting({ title: 'Replace everything?', records, text: `${about} Everything here will be replaced with it.` });
    } catch (error) {
      say(error.message, 'bad');
    }
  }
  const sample = () => setWaiting({ title: 'Start again?', records: sampleRecords(SHOPS[name]), text: 'Everything you did here will be replaced with fresh sample data.' });
  async function replace() {
    try {
      await log.replaceWith(waiting.records);
    } catch (error) {
      console.error(error);
      setWaiting(null);
      return say('This could not be opened. Nothing was changed.', 'bad');
    }
    startOver(name);
  }
  return html`<div class="stack narrow">
    <p>${shop.seen.size.toLocaleString('en')} records live in this browser, and nowhere else. ${shop.backupAt ? `Last backup asked for: ${fullDate(shop.backupAt)}. Look in your downloads to be sure the file is there.` : 'There is no backup yet.'}</p>
    <div class="row"><button class="main" onClick=${save}>Save a backup</button>
      <label class="second file">Open a backup<input type="file" accept="application/json" onChange=${read} /></label></div>
    <p class="quiet">Keep the file on another device. It holds customer names and phone numbers, so keep it private.</p>
    ${SHOPS[name] && html`<h3>Sample shop</h3><p>Try anything you like. You can always start again.</p>
      <div class="row"><button class="second" onClick=${sample}>Start again with the sample</button></div>`}
    ${waiting && html`<${Sheet} title=${waiting.title} onClose=${() => setWaiting(null)}><p>${waiting.text}</p>
      <div class="row end"><button class="plain" onClick=${() => setWaiting(null)}>Keep what I have</button>
        <button class="main" onClick=${replace}>Replace it</button></div><//>`}
  </div>`;
}

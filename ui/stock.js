import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { format, sum } from '../engine/money.js';
import { lowStock } from '../engine/reports.js';
import { forSale, PLACES, stockList, stockOf } from '../engine/state.js';
import { Buying } from './buying.js';
import { Count } from './count.js';
import { Labels } from './labels.js';
import { clock, cx, dayName, Empty, Icon, Ks, many, Photo, Pick, Sheet, Stepper, Text, variantName } from './parts.js';
import { useShop } from './store.js';

const VIEWS = [['pieces', 'Pieces'], ['count', 'Count'], ['buying', 'Buying'], ['labels', 'Labels']];

export function Stock() {
  const { allowed } = useShop();
  const [view, setView] = useState('pieces');
  const views = VIEWS.filter(([id]) => allowed('stock') || ['pieces', 'labels'].includes(id));
  // Somebody may lose this right while the page is open.
  const shown = views.some(([id]) => id === view) ? view : 'pieces';
  const View = { pieces: Pieces, count: Count, buying: Buying, labels: Labels }[shown];
  return html`<div class="page">
    <header class="page-top"><h1>Stock</h1><${Pick} label="Stock" value=${shown} onPick=${setView} options=${views} /></header>
    <${View} />
  </div>`;
}

function Pieces() {
  const { shop, act, say, allowed } = useShop();
  const [text, setText] = useState('');
  const [openId, setOpen] = useState(null);
  const here = stockList(shop);
  const kept = sum(here, (v) => stockOf(shop, v.id).aside);
  const free = (list) => sum(list, (v) => stockOf(shop, v.id).free);
  const hidden = free(here.filter((v) => !forSale(shop, v.id)));
  const products = Object.values(shop.products)
    .filter((p) => p.name.toLowerCase().includes(text.toLowerCase().trim()))
    .map((product) => {
      const own = here.filter((v) => v.product === product.id);
      const stock = own.map((v) => stockOf(shop, v.id));
      return { product, own, left: sum(stock, (s) => s.free), value: sum(stock, (s) => s.value) };
    })
    .filter(({ own }) => own.length);
  const low = lowStock(shop);
  const empty = here.filter((v) => forSale(shop, v.id) && stockOf(shop, v.id).shop === 0 && stockOf(shop, v.id).store > 0);

  async function fill() {
    const lines = empty.map((v) => ({ variant: v.id, qty: Math.min(2, stockOf(shop, v.id).store) }));
    if (await act(rules.move, { lines, from: 'store', to: 'shop' })) {
      say(`${many(sum(lines, (l) => l.qty), 'piece')} moved to the shop floor.`);
    }
  }
  return html`
    <div class="facts">
      <p><b>${format(free(here) - hidden)}</b> pieces to sell${kept > 0 && `, ${kept} set aside`}${hidden > 0 && `, ${hidden} hidden`}</p>
      ${allowed('reports') && html`<p><b><${Ks} of=${sum(products, (p) => p.value)} /></b> at cost</p>`}
      <p><b>${low.length}</b> ${low.length === 1 ? 'size' : 'sizes'} running low</p>
    </div>
    ${empty.length > 0 && html`<div class="notice">
      <p>${many(empty.length, 'size')} missing from the shop floor, but waiting in the storeroom.</p>
      <button class="second" onClick=${fill}>Bring them out</button>
    </div>`}
    <div class="tools"><div class="find"><${Icon} name="search" /><input value=${text} onInput=${(e) => setText(e.target.value)}
      placeholder="Find an item" aria-label="Find an item" /></div></div>
    <ul class="list">
      ${products.map(({ product, own, left, value }) => html`<li key=${product.id}>
        <button class="list-row" onClick=${() => setOpen(product.id)}>
          <${Photo} of=${own[0].photo} />
          <span>${product.name}<small>${many(new Set(own.map((v) => v.colour)).size, 'colour')}, ${many(own.length, 'size')}</small></span>
          ${allowed('reports') && html`<span class="quiet wide-only"><${Ks} of=${value} /></span>`}
          <b>${left}<small> left</small></b>
        </button></li>`)}
    </ul>
    ${!products.length && html`<${Empty} title="Nothing here">${text ? 'Try a shorter word.' : 'Add your first item in Setup.'}<//>`}
    ${openId && html`<${Matrix} product=${shop.products[openId]} onClose=${() => setOpen(null)} />`}`;
}

// Colour down the side, size across: the way every clothing shop thinks about stock.
function Matrix({ product, onClose }) {
  const { shop } = useShop();
  const own = stockList(shop).filter((v) => v.product === product.id);
  const colours = [...new Map(own.map((v) => [v.colour, v])).values()];
  const sizes = [...new Set(own.map((v) => v.size))];
  const [variant, setVariant] = useState(null);
  return html`<${Sheet} title=${product.name} onClose=${onClose} wide>
    <div class="scroll"><table class="matrix">
      <thead><tr><td />${sizes.map((s) => html`<th scope="col">${s}</th>`)}</tr></thead>
      <tbody>${colours.map((c) => html`<tr>
        <th scope="row"><${Photo} of=${c.photo} /><span>${c.colourName}</span></th>
        ${sizes.map((size) => {
          const v = own.find((x) => x.colour === c.colour && x.size === size);
          if (!v) return html`<td />`;
          const { shop: floor, store, free } = stockOf(shop, v.id);
          const isLow = free <= shop.settings.lowAt;
          return html`<td><button aria-pressed=${v === variant} class=${cx(isLow && 'low')} onClick=${() => setVariant(v)}
            aria-label=${`${c.colourName}, ${size}: ${floor} on the floor, ${store} in the storeroom`}>
            <b>${floor}</b><small>+${store}</small></button></td>`;
        })}
      </tr>`)}</tbody>
    </table></div>
    ${variant ? html`<${OneSize} key=${variant.id} variant=${variant} />`
      : html`<p class="quiet">The big number is on the shop floor. The small one is in the storeroom. Tap a size to move it or see its history.</p>`}
  <//>`;
}

const WHY = { sale: 'Sold', receive: 'Arrived', count: 'Counted', move: 'Moved', aside: 'Set aside', damage: 'Damaged',
  start: 'First stock', sendBack: 'Sent back', asideCancel: 'Set aside cancelled' };

const REASON = { new: 'First stock', found: 'Found', back: 'Came back' };
// A record from before the third round does not say why. Then the whole sale has to answer.
const why = (shop, { type, qty, ref, why: reason }) => {
  if (reason) return REASON[reason];
  if (type !== 'sale' || qty < 0) return WHY[type];
  return shop.sales.get(ref).back ? 'Came back' : 'Found';
};

function OneSize({ variant }) {
  const { shop, act, say, sure, allowed } = useShop();
  const stock = stockOf(shop, variant.id);
  // Every action ends at zero, so a second tap has nothing left to move.
  const [qty, setQty] = useState(0);
  const [from, setFrom] = useState(stock.store ? 'store' : 'shop');
  const [note, setNote] = useState('');
  const to = from === 'store' ? 'shop' : 'store';
  const [limit, setLimit] = useState(12);
  const moves = shop.stock[variant.id]?.moves ?? [];
  const history = moves.slice(-limit).reverse();

  async function move() {
    if (await act(rules.move, { lines: [{ variant: variant.id, qty }], from, to })) {
      say('Moved.');
      setQty(0);
    }
  }
  async function damaged() {
    const worth = rules.countValue(shop, variant.id, -qty);
    const text = `${many(qty, 'piece')} of ${variantName(variant)} will be written off as a loss of ${format(-worth)} Ks. This cannot be undone.`;
    if (!(await sure('Take them out?', text, 'Take out'))) return;
    if (await act(rules.damage, { variant: variant.id, place: from, qty, note, shown: -worth })) {
      say('Taken out of the stock.');
      setNote('');
      setQty(0);
    }
  }
  return html`<div class="one-size">
    <h3>${variantName(variant)}</h3>
    <div class="row">
      <${Pick} small label="From" value=${from} onPick=${(place) => { setFrom(place); setQty(0); }}
        options=${[['store', `Storeroom, ${stock.store}`], ['shop', `Shop floor, ${stock.shop}`]]} />
      <${Stepper} value=${qty} max=${stock[from]} onChange=${setQty} label=${variantName(variant)} />
      <button class="second" disabled=${!qty} onClick=${move}>Move to ${PLACES[to].toLowerCase()}</button>
    </div>
    ${allowed('stock') && html`<div class="row">
      <${Text} label="Damaged? Write what happened" value=${note} onInput=${setNote} />
      <button class="second" disabled=${!note.trim() || !qty} onClick=${damaged}>Take out</button>
    </div>`}
    <ul class="list small">${history.map((m) => html`<li class="list-row flat">
      <span>${why(shop, m)}<small>${dayName(m.at)}, ${clock(m.at)}, ${shop.staff[m.by]?.name}</small></span>
      <span class="quiet">${PLACES[m.place]}</span><b class="number">${m.qty > 0 ? `+${m.qty}` : m.qty}</b></li>`)}</ul>
    ${moves.length > limit && html`<button class="plain" onClick=${() => setLimit(limit + 30)}>Show earlier</button>`}
  </div>`;
}

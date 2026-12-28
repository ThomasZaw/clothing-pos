import { html, useState } from '../vendor/preact-htm.js';
import { priceOf, stockOf } from '../engine/state.js';
import { format } from '../engine/money.js';
import { Empty, Icon, Pick, Select } from './parts.js';
import { Barcode } from './receipt.js';
import { useShop } from './store.js';

export function Labels() {
  const { shop } = useShop();
  const products = Object.values(shop.products).filter((p) => p.active);
  const [id, setId] = useState(products[0]?.id);
  const [how, setHow] = useState('one');
  const product = shop.products[id];
  const variants = Object.values(shop.variants).filter((v) => v.product === id && v.active);
  const copies = (v) => (how === 'one' ? 1 : stockOf(shop, v.id).free);
  const tags = variants.flatMap((v) => Array.from({ length: copies(v) }, () => v));
  if (!product) return html`<${Empty} title="Nothing to label">Add an item in Setup first.<//>`;
  return html`
    <div class="tools">
      <${Select} label="Item" value=${id} onChange=${setId} options=${products.map((p) => [p.id, p.name])} />
      <div class="field"><span>How many</span><${Pick} small label="How many" value=${how} onPick=${setHow}
        options=${[['one', 'One of each size'], ['all', 'One for every piece']]} /></div>
      <button class="main" onClick=${() => print()}><${Icon} name="print" /> Print ${tags.length}</button>
    </div>
    <div class="tags print-area">${tags.map((v) => html`<div class="tag">
      <i class="hole" />
      <p class="tag-shop">${shop.settings.name}</p>
      <p>${product.name}</p>
      <p class="tag-size"><b>${v.size}</b><span>${v.colourName}</span></p>
      <p class="tag-price">${format(priceOf(product))} Ks</p>
      <${Barcode} text=${v.code} height=${30} />
      <p class="tag-code">${v.code}</p>
    </div>`)}</div>`;
}

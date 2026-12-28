import { html, useState } from '../vendor/preact-htm.js';
import { priceOf, stockOf } from '../engine/state.js';
import { cx, Ks, Photo, Sheet } from './parts.js';
import { useShop } from './store.js';

export function useChoice(variants) {
  const { shop, cart } = useShop();
  const inCart = (id) => cart.lines.find((l) => l.variant === id)?.qty ?? 0;
  const colours = [...new Map(variants.map((v) => [v.colour, v])).values()];
  const hasSome = (c) => variants.some((v) => v.colour === c.colour && stockOf(shop, v.id).free);
  const [name, setName] = useState((colours.find(hasSome) ?? colours[0]).colour);
  const colour = colours.find((c) => c.colour === name) ?? colours[0];
  const sizes = variants
    .filter((v) => v.colour === colour.colour)
    .map((variant) => {
      const { shop: floor, store } = stockOf(shop, variant.id);
      return { variant, floor: Math.max(0, floor - inCart(variant.id)), store, left: floor + store - inCart(variant.id) };
    });
  return { colours, colour, setColour: (c) => setName(c.colour), sizes };
}

export function ColourPick({ colours, value, onPick }) {
  return html`<div class="colours" role="group" aria-label="Colour">
    ${colours.map((c) => html`<button aria-pressed=${c === value} onClick=${() => onPick(c)}>
      <${Photo} of=${c.photo} /><span>${c.colourName}</span>
    </button>`)}
  </div>`;
}

const howMany = ({ floor, store, left }) => {
  if (left <= 0) return 'None left';
  return floor > 0 ? `${floor} here` : `${store} in storeroom`;
};

export function SizeButtons({ sizes, onPick }) {
  return html`<div class="sizes" role="group" aria-label="Size">
    ${sizes.map((size) => html`<button class=${cx(size.left <= 0 && 'gone')} onClick=${() => onPick(size.variant)}>
      <b>${size.variant.size}</b><small>${howMany(size)}</small>
    </button>`)}
  </div>`;
}

export function Chooser({ product, variants, onAdd, onClose }) {
  const { colours, colour, setColour, sizes } = useChoice(variants);
  const pick = (variant) => {
    onAdd(variant);
    onClose();
  };
  return html`<${Sheet} title=${product.name} onClose=${onClose} wide>
    <div class="chooser">
      <div class="chooser-photo">
        <${Photo} key=${colour.colour} of=${colour.photo} alt=${`${product.name}, ${colour.colourName}`} />
      </div>
      <div>
        <p class="chooser-price"><${Ks} of=${priceOf(product)} /></p>
        ${colours.length > 1 && html`<${ColourPick} colours=${colours} value=${colour} onPick=${setColour} />`}
        <${SizeButtons} sizes=${sizes} onPick=${pick} />
      </div>
    </div>
  <//>`;
}

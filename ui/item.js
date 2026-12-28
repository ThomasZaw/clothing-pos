import { html } from '../vendor/preact-htm.js';
import { COLOURS, GARMENTS, photoOf } from '../shops/garments.js';
import { Photo, Select, Text } from './parts.js';

// Small pieces that Setup and the start page share.
export const LOOKS = [['paper', 'Paper'], ['rail', 'Rail'], ['tiles', 'Tiles'], ['cloth', 'Silk house'], ['scan', 'Fast counter']];
export const ROUNDING = [['1', 'No rounding'], ['50', '50 Ks'], ['100', '100 Ks']];

const upper = (word) => word[0].toUpperCase() + word.slice(1);

// A new item uses one of the sample photos. value: { garment, colours, sizes }
export function ColoursAndSizes({ value: { garment, colours, sizes }, onChange }) {
  const flip = (c) => onChange({ colours: colours.includes(c) ? colours.filter((x) => x !== c) : [...colours, c] });
  return html`
    <${Select} label="Photo" value=${garment} onChange=${(g) => onChange({ garment: g, colours: [] })} options=${Object.keys(GARMENTS).map((g) => [g, upper(g)])} />
    <div class="colours" role="group" aria-label="Colours">${GARMENTS[garment].colours.map((c) => html`<button type="button" aria-pressed=${colours.includes(c)}
      onClick=${() => flip(c)}><${Photo} of=${photoOf(garment, c)} /><span>${COLOURS[c][0]}</span></button>`)}</div>
    <${Text} label="Sizes" value=${sizes} onInput=${(text) => onChange({ sizes: text })} hint="Put a comma between them." />`;
}

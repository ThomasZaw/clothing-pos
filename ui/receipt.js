import { html } from '../vendor/preact-htm.js';
import { barcodePath } from '../engine/barcode.js';
import { format, sum } from '../engine/money.js';
import { clock, fullDate, variantName } from './parts.js';

export const WAYS = { cash: 'Cash', kbz: 'KBZPay', wave: 'WavePay', card: 'Card', bank: 'Bank' };

export function Barcode({ text, height = 38 }) {
  const { path, width } = barcodePath(text, height);
  return html`<svg class="barcode" viewBox=${`0 0 ${width} ${height}`} role="img" aria-label=${`Barcode ${text}`}
    preserveAspectRatio="none" shape-rendering="crispEdges"><path d=${path} /></svg>`;
}

const Row = ({ name, amount, strong }) =>
  html`<div class=${strong ? 'r-row strong' : 'r-row'}><span>${name}</span><span>${format(amount)}</span></div>`;

// The same paper on the screen, in the history and from the printer.
export function Receipt({ shop, sale }) {
  const { settings } = shop;
  const full = (line) => shop.variants[line.variant];
  const nameOf = (line) => shop.products[full(line).product].name;
  const before = sum(sale.lines, (l) => l.price * l.qty);
  const saved = before - sale.total;
  const tax = sale.tax - (sale.back?.tax ?? 0);
  const paidIn = sale.payments.filter((p) => p.amount > 0);
  const paidOut = sale.payments.filter((p) => p.amount < 0);

  return html`<article class="receipt">
    <header>
      <p class="r-shop">${settings.name}</p>
      <p>${settings.address}</p>
      <p>${settings.phone}</p>
    </header>
    <p class="r-when"><span>${fullDate(sale.at)}, ${clock(sale.at)}</span><span>${shop.staff[sale.by]?.name}</span></p>
    ${sale.lines.map((line) => html`<div class="r-item">
      <span>${nameOf(line)}<small>${variantName(full(line))}${line.qty > 1 && `, ${line.qty} x ${format(line.price)}`}</small></span>
      <span>${format(line.price * line.qty)}</span>
    </div>`)}
    ${sale.back?.lines.map((line) => html`<div class="r-item">
      <span>${nameOf(line)}<small>${variantName(full(line))}, came back</small></span>
      <span>${format(-(line.credit ?? line.total))}</span>
    </div>`)}
    <div class="r-sum">
      ${saved > 0 && html`<${Row} name=${sale.level ? `${sale.level} member` : 'Discount'} amount=${-saved} />`}
      ${sale.aside && html`<${Row} name="Already paid" amount=${sale.due - sale.total} />`}
      <${Row} name=${sale.due < 0 ? 'Give back' : 'Total'} amount=${Math.abs(sale.due)} strong />
      ${tax !== 0 && html`<${Row} name=${`${tax > 0 ? 'Tax inside' : 'Tax given back'}, ${sale.taxPercent}%`} amount=${tax} />`}
      ${sale.rounding !== 0 && html`<${Row} name="Rounded" amount=${-sale.rounding} />`}
      ${paidIn.map((p) => html`<${Row} name=${WAYS[p.way]} amount=${p.way === 'cash' ? p.given : p.amount} />`)}
      ${paidOut.map((p) => html`<${Row} name=${`${WAYS[p.way]}, given back`} amount=${-p.amount} />`)}
      ${sale.change > 0 && html`<${Row} name="Change" amount=${sale.change} />`}
    </div>
    <footer>
      <p>${settings.thanks}</p>
      <${Barcode} text=${sale.no} />
      <p>${sale.no}</p>
    </footer>
  </article>`;
}

import { html } from '../vendor/preact-htm.js';
import { barcodePath } from '../engine/barcode.js';
import { format, sum } from '../engine/money.js';
import { returnWords, termsOf } from '../engine/rules.js';
import { clock, fullDate, variantName } from './parts.js';

export const WAYS = { cash: 'Cash', kbz: 'KBZPay', wave: 'WavePay', card: 'Card', bank: 'Bank' };

export function Barcode({ text, height = 38 }) {
  const { path, width } = barcodePath(text, height);
  return html`<svg class="barcode" viewBox=${`0 0 ${width} ${height}`} role="img" aria-label=${`Barcode ${text}`}
    preserveAspectRatio="none" shape-rendering="crispEdges"><path d=${path} /></svg>`;
}

const Row = ({ name, amount, strong }) =>
  html`<div class=${strong ? 'r-row strong' : 'r-row'}><span>${name}</span><span>${format(amount)}</span></div>`;

const Top = ({ settings }) => html`<header>
  <p class="r-shop">${settings.name}</p>
  <p>${settings.address}</p>
  <p>${settings.phone}</p>
</header>`;

// The same paper on the screen, in the history and from the printer.
export function Receipt({ shop, sale }) {
  const { settings } = shop;
  const before = sum(sale.lines, (l) => l.price * l.qty);
  const saved = before - sale.total;
  // The pieces that came back keep the tax they were sold with, even if the shop pays another percent now.
  const taxBack = sale.back?.tax ?? 0;
  const oldPercent = sale.back && shop.sales.get(sale.back.sale).taxPercent;
  const isOneTax = !taxBack || !sale.tax || oldPercent === sale.taxPercent;
  const taxes = isOneTax ? [[sale.tax - taxBack, sale.tax ? sale.taxPercent : oldPercent]] : [[sale.tax, sale.taxPercent], [-taxBack, oldPercent]];
  const paidIn = sale.payments.filter((p) => p.amount > 0);
  const paidOut = sale.payments.filter((p) => p.amount < 0);

  return html`<article class="receipt">
    <${Top} settings=${settings} />
    <p class="r-when"><span>${fullDate(sale.at)}, ${clock(sale.at)}</span><span>${shop.staff[sale.by]?.name}</span></p>
    ${sale.lines.map((line) => html`<div class="r-item">
      <span>${line.name}<small>${variantName(line)}${line.qty > 1 && `, ${line.qty} x ${format(line.price)}`}</small></span>
      <span>${format(line.price * line.qty)}</span>
    </div>`)}
    ${sale.back?.lines.map((line) => html`<div class="r-item">
      <span>${line.name}<small>${variantName(line)}, ${line.qty > 1 && `${line.qty} `}came back${line.damaged && ', damaged'}</small></span>
      <span>${format(-(line.credit ?? line.total))}</span>
    </div>`)}
    <div class="r-sum">
      ${saved > 0 && html`<${Row} name=${sale.level ? `${sale.level} member` : 'Discount'} amount=${-saved} />`}
      ${sale.aside && html`<${Row} name="Already paid" amount=${sale.due - sale.total} />`}
      <${Row} name=${sale.due < 0 ? 'Give back' : 'Total'} amount=${Math.abs(sale.due)} strong />
      ${taxes.map(([tax, percent]) => tax !== 0 && html`<${Row} name=${`${tax > 0 ? 'Tax inside' : 'Tax given back'}, ${percent}%`} amount=${tax} />`)}
      ${sale.rounding !== 0 && html`<${Row} name="Rounded" amount=${-sale.rounding} />`}
      ${paidIn.map((p) => html`<${Row} name=${WAYS[p.way]} amount=${p.way === 'cash' ? p.given : p.amount} />`)}
      ${paidOut.map((p) => html`<${Row} name=${`${WAYS[p.way]}, given back`} amount=${-p.amount} />`)}
      ${sale.change > 0 && html`<${Row} name="Change" amount=${sale.change} />`}
    </div>
    <footer>
      ${settings.refunds && html`<p>${returnWords(termsOf(shop, sale))}</p>`}
      <p>${settings.thanks}</p>
      <${Barcode} text=${sale.no} />
      <p>${sale.no}</p>
    </footer>
  </article>`;
}

// The paper for a set-aside. The customer keeps it, and the number finds the bag again.
export function Slip({ shop, item }) {
  const { settings } = shop;
  const customer = shop.customers[item.customer];
  return html`<article class="receipt">
    <${Top} settings=${settings} />
    <p class="r-when"><span>Set aside, ${fullDate(item.at)}</span><span>${item.no}</span></p>
    <p>${customer.name}, ${customer.phone}</p>
    ${item.lines.map((line) => html`<div class="r-item">
      <span>${shop.products[shop.variants[line.variant].product].name}<small>${variantName(shop.variants[line.variant])}</small></span>
      <span>${line.qty}</span>
    </div>`)}
    <div class="r-sum">
      <${Row} name="Price" amount=${item.total} />
      <${Row} name="Paid" amount=${item.paid} />
      <${Row} name="Still to pay" amount=${item.total - item.paid} strong />
    </div>
    <footer>
      <p>Please collect by ${fullDate(item.collectBy)}.</p>
      ${item.no && html`<${Barcode} text=${item.no} /><p>${item.no}</p>`}
    </footer>
  </article>`;
}

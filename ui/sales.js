import { html, useState } from '../vendor/preact-htm.js';
import { givesMoneyBack, returnValue, returnWords, termsOf } from '../engine/rules.js';
import { format, sum } from '../engine/money.js';
import { startOfDay } from '../engine/reports.js';
import { clock, cx, dayName, Empty, Icon, Ks, many, Photo, Pick, Stepper, useScanner, variantName } from './parts.js';
import { Receipt } from './receipt.js';
import { newCart, useShop } from './store.js';

export function Sales() {
  const { shop, say } = useShop();
  const [text, setText] = useState('');
  const [openId, setOpen] = useState(null);
  const [limit, setLimit] = useState(40);
  const all = [...shop.sales.values()].reverse();
  const needle = text.toLowerCase().trim();
  const about = (s) => `${s.no} ${shop.customers[s.customer]?.name ?? ''} ${shop.customers[s.customer]?.phone ?? ''} ${worth(s)}`;
  const found = needle ? all.filter((s) => about(s).toLowerCase().includes(needle)) : all;
  const sale = shop.sales.get(openId);
  const totals = new Map();
  for (const s of found) totals.set(startOfDay(s.at), (totals.get(startOfDay(s.at)) ?? 0) + worth(s));
  const days = Map.groupBy(found.slice(0, limit), (s) => startOfDay(s.at));

  useScanner((code) => {
    const match = all.find((s) => s.no === code.toUpperCase());
    if (match) setOpen(match.id);
    else say(`No receipt with the number ${code}.`, 'bad');
  });

  return html`<div class=${cx('page split', sale && 'has-open')}>
    <section>
      <header class="page-top"><h1>Receipts</h1></header>
      <div class="tools"><div class="find"><${Icon} name="search" />
        <input value=${text} onInput=${(e) => setText(e.target.value)} placeholder="Number, name, phone or amount" aria-label="Find a receipt" /></div></div>
      ${[...days].map(([day, sales]) => html`<div key=${day}>
        <h3 class="day"><span>${dayName(day)}</span><span>Receipts ${format(totals.get(day))}</span></h3>
        <ul class="list">${sales.map((s) => html`<li key=${s.id}>
          <button class="list-row" aria-pressed=${s.id === openId} onClick=${() => setOpen(s.id)}>
            <span>${shop.customers[s.customer]?.name ?? s.no}<small>${clock(s.at)}, ${what(s)}</small></span>
            <b class="number">${format(worth(s))}</b>
          </button></li>`)}</ul>
      </div>`)}
      ${!found.length && html`<${Empty} title="No receipt found">Try the last numbers, or scan the receipt.<//>`}
      ${found.length > limit && html`<button class="second" onClick=${() => setLimit(limit + 80)}>Show older receipts</button>`}
    </section>
    <section class="detail">
      ${sale ? html`<${SaleDetail} key=${sale.id} sale=${sale} onBack=${() => setOpen(null)} />`
        : html`<${Empty} title="Choose a receipt">Print it again, return a piece or exchange a size.<//>`}
    </section>
  </div>`;
}

// What the receipt is worth, after the cash was rounded. A deposit or a first part may have come on another day.
// So this is not the money of that day. The money book on the Money page has that.
const worth = (sale) => sale.total - (sale.back?.credit ?? 0) - sale.rounding;

function what(sale) {
  if (!sale.lines.length) return 'return';
  const pieces = sum(sale.lines, (l) => l.qty);
  return `${many(pieces, 'piece')}${sale.back ? ', exchange' : ''}`;
}

function SaleDetail({ sale, onBack }) {
  const { shop, cart, setCart, hasMoney, go, say } = useShop();
  const [choosing, setChoosing] = useState(false);
  const [lines, setLines] = useState(sale.lines.map((_, index) => ({ index, qty: 0, damaged: false })));
  const [reason, setReason] = useState('Wrong size');
  // The same piece may have come back at another till while this page was open.
  const chosen = lines.filter((l) => l.qty && l.qty <= sale.lines[l.index].qty - sale.lines[l.index].gone);
  const credit = sum(returnValue(sale, chosen), (l) => l.credit);
  const canReturn = sale.lines.some((l) => l.gone < l.qty);
  const change = (index, changes) => setLines(lines.map((l) => (l.index === index ? { ...l, ...changes } : l)));

  function toBill() {
    if (hasMoney()) return;
    if (cart.lines.length) return say('Finish or hold the bill you have open first.', 'bad');
    setCart({ ...newCart(), customer: sale.customer, back: { sale: sale.id, lines: chosen, reason } });
    go('sell');
  }
  return html`
    <button class="plain only-phone" onClick=${onBack}><${Icon} name="back" /> All receipts</button>
    ${!choosing ? html`<${Receipt} shop=${shop} sale=${sale} />
      <div class="row center">
        <button class="second" onClick=${() => print()}><${Icon} name="print" /> Print</button>
        <button class="main" disabled=${!canReturn} onClick=${() => setChoosing(true)}>Return or exchange</button>
      </div>`
    : html`<div class="returning">
        <h2>What is coming back?</h2>
        <ul class="list">${sale.lines.map((line, i) => {
          const variant = shop.variants[line.variant];
          const left = line.qty - line.gone;
          return html`<li class="list-row flat">
            <${Photo} of=${variant.photo} />
            <span>${line.name}<small>${variantName(line)}${left ? '' : ', already back'}</small>
              ${lines[i].qty > 0 && html`<label class="check"><input type="checkbox" checked=${lines[i].damaged}
                onChange=${(e) => change(i, { damaged: e.target.checked })} /> It is damaged</label>`}</span>
            <${Stepper} value=${lines[i].qty} max=${left} onChange=${(qty) => change(i, { qty })} label=${`coming back, ${line.name}, ${variantName(line)}`} />
          </li>`;
        })}</ul>
        <${Pick} small label="Why" value=${reason} onPick=${setReason}
          options=${['Wrong size', 'Changed mind', 'Fault'].map((r) => [r, r])} />
        <p class="bill-total"><span>Worth</span><b><${Ks} of=${credit} /></b></p>
        <div class="row end">
          <button class="plain" onClick=${() => setChoosing(false)}>Go back</button>
          <button class="main" disabled=${!chosen.length} onClick=${toBill}>Continue to the bill</button>
        </div>
        <p class="quiet">${givesMoneyBack(termsOf(shop, sale)) ? 'Add new pieces there for an exchange, or give the money back.'
          : 'This shop gives no money back. Add new pieces there for at least the same amount.'} ${returnWords(termsOf(shop, sale))}</p>
      </div>`}`;
}

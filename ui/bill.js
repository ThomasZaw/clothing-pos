import { html, useEffect, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { format, sum } from '../engine/money.js';
import { openDay } from '../engine/state.js';
import { clock, cx, Empty, Field, Icon, Ks, many, Money, Photo, Pick, Rolling, Sheet, Stepper, variantName } from './parts.js';
import { CustomerPicker } from './people.js';
import { WAYS } from './receipt.js';
import { SetAside } from './aside.js';
import { newCart, useShop } from './store.js';

// Bills that wait: on hold, or left open somewhere with wallet money already in. No money may be without a bill.
export function waitingBills(shop, cart) {
  // Another window may have finished a bill that is still on hold here.
  const held = Object.values(shop.held).filter((h) => !shop.bills[h.cart.bill]?.isPaid);
  const known = new Set([cart.bill, ...held.map((h) => h.cart.bill)]);
  const left = Object.values(shop.bills).filter((b) => b.parts.length && !known.has(b.cart.bill));
  return [...held, ...left.map((b) => ({ ...b, id: b.cart.bill, isLeft: true, pieces: sum(b.cart.lines, (l) => l.qty) }))];
}

export function Bill({ open, onClose, onPay }) {
  const { shop, cart, setCart, hasMoney, act, say, sure } = useShop();
  const [editing, setEditing] = useState(null);
  const [sheet, setSheet] = useState(null);
  const priced = rules.priceCart(shop, cart);
  const back = cart.back && rules.returnValue(shop.sales.get(cart.back.sale), cart.back.lines);
  const credit = back ? back.reduce((n, l) => n + l.credit, 0) : 0;
  const due = priced.total - credit;
  const held = waitingBills(shop, cart);
  const parts = rules.partsOf(shop, cart.bill);
  const isEmpty = !cart.lines.length && !back && !parts.length;
  const saved = priced.gross - priced.total;

  const change = (variant, changes) =>
    hasMoney() || setCart((old) => ({
      ...old,
      lines: old.lines.map((l) => (l.variant === variant ? { ...l, ...changes } : l)).filter((l) => l.qty > 0),
    }));

  function remove({ variant, qty, off }) {
    if (hasMoney()) return;
    setEditing(null);
    // The last piece is gone, so the next one is for somebody else. The old customer and discount go too.
    if (cart.lines.length === 1 && !back) return empty('Removed.');
    change(variant, { qty: 0 });
    // Undo brings back this one line, not the whole old bill. Something new may be on it by then.
    say('Removed.', 'good', () => setCart((now) => ({
      ...now, lines: [...now.lines.filter((l) => l.variant !== variant), { variant, qty, off }],
    })));
  }
  function empty(text) {
    const before = cart;
    setCart(newCart());
    say(text, 'good', () => setCart((now) => (now.lines.length ? now : before)));
  }
  const clear = () => hasMoney() || empty('Bill cleared.');
  async function hold() {
    if (await act(rules.hold, { cart, pieces: cart.lines.reduce((n, l) => n + l.qty, 0), total: due }, cart.id)) setCart(newCart());
  }
  async function takeBack(item) {
    if (item.isLeft) {
      const text = 'Another window may still have this bill open. Only one of them can finish it.';
      if (await sure('Go on with this bill?', text, 'Open it')) setCart({ ...newCart(), ...item.cart });
      return setSheet(null);
    }
    // The bill is kept in this window first. If the till stops in between, it is still on hold.
    const claim = crypto.randomUUID();
    const bill = { ...newCart(), ...item.cart, id: crypto.randomUUID(), claim };
    setCart(bill);
    setCart((await act(rules.unhold, { id: item.id }, claim)) ? bill : newCart());
    setSheet(null);
  }
  function pay() {
    if (!openDay(shop)) return say('Open the day first. You will find it in Money.', 'bad');
    if (due < 0 && !rules.givesMoneyBack(rules.termsOf(shop, shop.sales.get(cart.back.sale)))) return say('This shop gives no money back. Add pieces for at least the same amount.', 'bad');
    onPay();
  }
  useEffect(() => {
    const keys = (event) => {
      if (event.key !== 'F9' || isEmpty || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      pay();
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  });

  return html`
    <aside class=${cx('bill', open && 'open')} aria-label="Bill">
      <header class="bill-top">
        <button class="round only-phone" onClick=${onClose} aria-label="Back"><${Icon} name="back" /></button>
        <p class="bill-shop">${shop.settings.name}</p>
        ${held.length > 0 && html`<button class="plain" onClick=${() => setSheet('held')}>${held.length} on hold</button>`}
        ${!isEmpty && html`<button class="plain" onClick=${clear}>Clear</button>`}
      </header>

      <div class="bill-lines">
        ${cart.lostBack && html`<p class="notice">The return on this bill was already done, so it is not here any more.</p>`}
        ${parts.map((p) => html`<p class="notice">${WAYS[p.way]} ${format(p.amount)} Ks is already in for this bill.</p>`)}
        ${isEmpty && html`<${Empty} title="Ready for the next customer">Tap a piece, or scan its tag.<//>`}
        ${back?.map((line) => html`<div class="bill-line back" key=${`back-${line.index}`}>
          <${Photo} of=${shop.variants[line.variant].photo} />
          <span class="bill-name">${shop.products[shop.variants[line.variant].product].name}
            <small>${variantName(shop.variants[line.variant])}, ${line.qty > 1 ? `${line.qty} coming back` : 'coming back'}${cart.back.lines.find((l) => l.index === line.index).damaged ? ', damaged' : ''}</small></span>
          <span class="number">${format(-line.credit)}</span>
        </div>`)}
        ${priced.lines.map((line) => {
          const variant = shop.variants[line.variant];
          const isOpen = editing === line.variant;
          return html`<div class=${cx('bill-line', isOpen && 'open')} key=${line.variant}>
            <button class="bill-tap" aria-expanded=${isOpen} onClick=${() => setEditing(isOpen ? null : line.variant)}>
              <${Photo} of=${variant.photo} />
              <span class="bill-name">${shop.products[variant.product].name}
                <small>${variantName(variant)}${line.qty > 1 ? `, ${line.qty} pieces` : ''}</small></span>
              <span class="number">${line.net < line.gross && html`<s>${format(line.gross)}</s>`}${format(line.net)}</span>
            </button>
            ${isOpen && html`<div class="bill-edit">
              <${Stepper} value=${line.qty} min=${1} onChange=${(qty) => change(line.variant, { qty })} label=${`${shop.products[variant.product].name}, ${variantName(variant)}`} />
              <${Pick} small label="Discount" value=${line.off?.value ?? 0}
                onPick=${(value) => change(line.variant, { off: value ? { kind: 'percent', value } : null })}
                options=${[[0, 'Full'], [10, '10%'], [20, '20%']]} />
              <button class="round" onClick=${() => remove(line)} aria-label="Remove"><${Icon} name="trash" /></button>
            </div>`}
          </div>`;
        })}
      </div>

      ${!isEmpty && html`<div class="bill-foot">
        <div class="bill-extra">
          <button class="line-button" onClick=${() => hasMoney() || setSheet('customer')}>
            <span>${cart.customer ? shop.customers[cart.customer].name : 'Add customer'}</span>
            ${priced.member && html`<b>${priced.member.name}, ${priced.member.percent}% off</b>`}
          </button>
          <button class="line-button" onClick=${() => hasMoney() || setSheet('discount')}>
            <span>${saved > 0 ? 'Discount' : 'Add discount'}</span>
            ${saved > 0 && html`<b class="number">${format(-saved)}</b>`}
          </button>
        </div>
        <div class="bill-total"><span>${due < 0 ? 'Give back' : 'Total'}</span><b><${Rolling} of=${Math.abs(due)} /></b></div>
        <div class="bill-actions">
          <button class="second" onClick=${hold} disabled=${Boolean(back)}>Hold</button>
          <button class="second" onClick=${() => hasMoney() || setSheet('aside')} disabled=${Boolean(back)}>Set aside</button>
          <button class="main pay" onClick=${pay}>${due < 0 ? 'Give money back' : 'Pay'}</button>
        </div>
      </div>`}
    </aside>

    ${sheet === 'customer' && html`<${CustomerPicker} onClose=${() => setSheet(null)}
      onPick=${(customer) => { setCart({ customer }); setSheet(null); }} />`}
    ${sheet === 'discount' && html`<${Discount} cart=${cart} onClose=${() => setSheet(null)}
      onSave=${(off) => { setCart({ off }); setSheet(null); }} />`}
    ${sheet === 'aside' && html`<${SetAside} total=${priced.total} onClose=${() => setSheet(null)} />`}
    ${sheet === 'held' && html`<${Sheet} title="On hold" onClose=${() => setSheet(null)}>
      <ul class="list">${held.map((item) => html`<li>
        <button class="list-row" onClick=${() => takeBack(item)} disabled=${!isEmpty}>
          <span>${shop.customers[item.cart.customer]?.name ?? 'No name'}<small>${clock(item.at)}, ${many(item.pieces, 'piece')}${item.isLeft ? ', not finished' : ''}</small>
            ${rules.partsOf(shop, item.cart.bill).map((p) => html`<small>${WAYS[p.way]} ${format(p.amount)} Ks is in</small>`)}</span>
          ${!item.isLeft && html`<b><${Ks} of=${item.total} /></b>`}
        </button></li>`)}</ul>
      ${!isEmpty && html`<p class="quiet">Finish or hold the bill you have open first.</p>`}
    <//>`}`;
}

function Discount({ cart, onSave, onClose }) {
  const [kind, setKind] = useState(cart.off?.kind ?? 'percent');
  const [value, setValue] = useState(cart.off?.value ?? 0);
  const save = (event) => {
    event.preventDefault();
    onSave(value ? { kind, value } : null);
  };
  return html`<${Sheet} title="Discount on everything" onClose=${onClose}>
    <form class="stack" onSubmit=${save}>
      <${Pick} label="Kind" value=${kind} onPick=${(k) => { setKind(k); setValue(0); }}
        options=${[['percent', 'Percent'], ['amount', 'Kyats']]} />
      ${kind === 'percent'
        ? html`<${Field} label="Percent off"><input type="number" min="0" max="100" value=${value || ''}
            onInput=${(e) => setValue(Math.min(100, Math.max(0, Math.floor(e.target.value))))} autofocus /><//>`
        : html`<${Money} label="Kyats off" value=${value} onInput=${setValue} autofocus />`}
      <div class="row end">
        ${cart.off && html`<button type="button" class="plain" onClick=${() => onSave(null)}>Remove discount</button>`}
        <button class="main">Use it</button>
      </div>
    </form>
  <//>`;
}

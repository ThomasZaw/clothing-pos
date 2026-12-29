import { html, useEffect, useLayoutEffect, useRef, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { format, likelyCash, roundDown, settle, sum } from '../engine/money.js';
import { openDay } from '../engine/state.js';
import { cx, Icon, Ks, Money, NOTES, Pick, Text } from './parts.js';
import { Receipt, WAYS } from './receipt.js';
import { newCart, useShop } from './store.js';

export function Pay({ onClose }) {
  const { shop, cart } = useShop();
  const [saleId, setSaleId] = useState(null);
  const box = useRef();
  // I keep the bill as it was when Pay opened, because the cart is emptied as soon as it is saved.
  const [bill] = useState(cart);
  // What the person sees while paying. If it changed when they press the button, they look again first.
  const look = () => ({ due: rules.dueOf(shop, bill), day: openDay(shop)?.id });
  const [seen, setSeen] = useState(look);

  useLayoutEffect(() => {
    const dialog = box.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  // Another window may have changed a price. Then the new amount shows here before anybody pays it.
  const lookAgain = () => {
    if (shop.bills[bill.bill]?.isPaid) return onClose();
    try {
      setSeen(look());
    } catch {
      onClose();
    }
  };
  const cancel = (event) => {
    event.preventDefault();
    onClose();
  };

  return html`<dialog class="pay-screen" ref=${box} onCancel=${cancel} aria-label="Pay">
    ${saleId
      ? html`<${Done} sale=${shop.sales.get(saleId)} onNext=${onClose} />`
      : html`<${Take} bill=${bill} ...${seen} onBack=${onClose} onDone=${setSaleId} onRefused=${lookAgain} />`}
  </dialog>`;
}

function Take({ bill, due, day, onBack, onDone, onRefused }) {
  const { shop, act, setCart, say } = useShop();
  const { ways, cashStep } = shop.settings;
  const [way, setWay] = useState(ways[0]);
  // Wallet money that is already in the books for this bill. A reload does not ask the customer for it again.
  const parts = rules.partsOf(shop, bill.bill);
  const seen = parts.map((p) => p.part);
  const [given, setGiven] = useState(0);
  // null: nobody typed yet, so it is the whole rest. A typed 0 is a 0.
  const [amount, setAmount] = useState(null);
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);

  const giveBack = due < 0;
  const taken = sum(parts, (p) => p.amount);
  const tooMuch = parts.length > 0 && taken > due;
  const left = tooMuch ? 0 : Math.abs(due) - taken;
  const isCash = way === 'cash';
  const now = isCash ? { way, given } : { way, amount: amount ?? left, ref: ref.trim() };
  const result = settle(left, isCash ? [{ way, given }] : [{ way, amount: now.amount }], cashStep);
  const cashDue = roundDown(left, cashStep);
  const isUsed = !isCash && shop.refs.has(ref.trim());

  const ready = !tooMuch && (giveBack || !left || (isCash ? given >= cashDue : now.amount > 0 && now.amount <= left));

  async function finish(payments) {
    if (busy) return;
    setBusy(true);
    const id = await act(rules.sale, { ...bill, payments, shown: due, seen, day }, bill.id);
    setBusy(false);
    if (!id) return onRefused();
    setCart(newCart());
    onDone(id);
  }
  async function add() {
    // Enter also comes here, and it does not know that the button is off.
    if (!ready) return;
    if (giveBack) return finish([{ way, ref: ref.trim() }]);
    if (result.ok) return finish(left ? [now] : []);
    if (busy) return;
    setBusy(true);
    const isIn = await act(rules.part, { cart: bill, ...now, shown: left, seen, day });
    setBusy(false);
    if (!isIn) return onRefused();
    say(`${WAYS[way]} ${format(now.amount)} Ks is in the books. Now the rest.`);
    setAmount(null);
    setRef('');
    setWay(ways.find((w) => w !== way) ?? way);
  }
  // The owner agrees first. Then the till says to send the money, and only after that it leaves the books.
  const takeOff = ({ part }) => act(rules.partBack, { bill: bill.bill, part, day, ask: true });
  const type = (digits) => setGiven((old) => Math.min(99999999, Number(`${old}${digits}`)));

  // Before the next key, not after the next paint. A fast hand types faster than the screen draws.
  useLayoutEffect(() => {
    const keys = (event) => {
      const isCovered = document.querySelectorAll('dialog[open]').length > 1;
      if (isCovered || event.target.tagName === 'INPUT') return;
      if (isCash && /^\d$/.test(event.key)) type(event.key);
      if (isCash && event.key === 'Backspace') setGiven((old) => Math.floor(old / 10));
      if (event.key === 'Enter' && event.target.tagName !== 'BUTTON') add();
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  });

  const label = () => {
    if (tooMuch) return `${format(taken - Math.max(0, due))} Ks too much is in`;
    if (giveBack) return `Give back ${format(isCash ? cashDue : left)} Ks`;
    if (isCash) return ready ? 'Take the cash' : `${format(cashDue - given)} Ks to go`;
    if (left && !now.amount) return 'Enter the amount';
    if (now.amount < left) return `Take ${format(now.amount)} Ks, then the rest`;
    return `I see it in ${WAYS[way]}`;
  };

  return html`<div class="take">
    <button class="round" onClick=${onBack} aria-label="Back to the bill"><${Icon} name="back" /></button>
    <div class="take-main" tabindex="-1" autofocus>
      <p class="take-label">${giveBack ? 'Give back' : parts.length ? 'Still to pay' : 'To pay'}</p>
      <p class="take-due"><${Ks} of=${isCash ? cashDue : left} /></p>
      ${isCash && cashDue !== left && html`<p class="quiet">${format(left)} Ks, rounded down to ${cashStep} Ks because it is cash.</p>`}
      ${parts.map((p) => html`<p class="quiet">${WAYS[p.way]} ${format(p.amount)} Ks is in.
        <button class="plain" onClick=${() => takeOff(p)}>Take it off</button></p>`)}
      <${Pick} label="How" value=${way} onPick=${setWay} options=${ways.map((w) => [w, WAYS[w]])} />

      ${isCash && !giveBack && html`
        <div class="cash">
          <div class="cash-side">
            <p class="cash-given"><span>Customer gives</span><b class="number">${format(given)}</b></p>
            <p class=${cx('cash-given', 'change', given >= cashDue && 'on')}>
              <span>Change</span><b class="number">${format(Math.max(0, given - cashDue))}</b></p>
            <div class="notes">
              <button onClick=${() => setGiven(cashDue)}>Exact</button>
              ${likelyCash(cashDue).map((n) => html`<button onClick=${() => setGiven(n)}>${format(n)}</button>`)}
            </div>
          </div>
          <div class="keys">
            ${['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0'].map((k) => html`<button onClick=${() => type(k)}>${k}</button>`)}
            <button onClick=${() => setGiven(Math.floor(given / 10))} aria-label="Remove one number"><${Icon} name="back" /></button>
          </div>
        </div>`}
      ${!isCash && html`<div class="wallet">
        ${!giveBack && html`<${Money} label=${`Amount in ${WAYS[way]}`} value=${amount ?? left} onInput=${setAmount}
          hint="Type less if the customer pays the rest another way." />`}
        <${Text} label="Last numbers of the transaction" value=${ref} onInput=${setRef} inputmode="numeric" maxlength="12"
          hint=${isUsed ? 'This number was used on another sale. Check it again.' : 'Look at the shop’s own phone, not the customer’s screen.'} />
      </div>`}
      <button class="main big" disabled=${!ready || busy} onClick=${add}>${label()}</button>
    </div>
  </div>`;
}

function notesFor(amount) {
  let left = amount;
  const notes = NOTES.flatMap((note) => {
    const n = Math.floor(left / note);
    left -= n * note;
    return n ? [`${n} x ${format(note)}`] : [];
  });
  return [...notes, ...(left ? [`${left} in small money`] : [])].join(',  ');
}

function Done({ sale, onNext }) {
  const { shop } = useShop();
  const next = useRef();
  useEffect(() => next.current.focus(), []);
  const out = sale.payments.find((p) => p.amount < 0);
  return html`<div class="done">
    <div class="done-words">
      ${sale.change > 0 && html`<p class="take-label">Change</p>
        <p class="take-due"><${Ks} of=${sale.change} /></p>
        <p class="quiet">${notesFor(sale.change)}</p>`}
      ${!sale.change && html`<p class="take-due words">${out ? `Give back ${format(-out.amount)} Ks` : 'Paid'}</p>`}
      <div class="row">
        <button class="main big" ref=${next} onClick=${onNext}>Next customer</button>
        <button class="second big" onClick=${() => print()}><${Icon} name="print" /> Print</button>
      </div>
    </div>
    <div class="printer"><div class="slot" /><div class="feed"><${Receipt} shop=${shop} sale=${sale} /></div></div>
  </div>`;
}

import { createContext, html, useContext, useEffect, useReducer, useRef, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { forSale } from '../engine/state.js';
import { Sheet } from './parts.js';
import { PinPad } from './pin.js';

const Shop = createContext();
export const useShop = () => useContext(Shop);
export const newCart = () => ({ id: crypto.randomUUID(), lines: [], customer: null, off: null, back: null, parts: [], claim: null });

// These rules can go on after a manager types a PIN.
const CAN_APPROVE = [rules.sale, rules.aside, rules.asideCancel, rules.product, rules.customer, rules.close];

// Each window has its own open bill, so two people never pay for the same one.
const cartKey = (name) => `${name}-bill`;
function readCart(name) {
  try {
    const cart = JSON.parse(sessionStorage.getItem(cartKey(name)));
    return Array.isArray(cart?.lines) ? cart : newCart();
  } catch {
    return newCart();
  }
}

// After a backup or a fresh sample, the open bill belongs to a shop that is gone.
export function startOver(name) {
  sessionStorage.removeItem(cartKey(name));
  location.reload();
}

// A bill can wait here for hours. Meanwhile an item may be hidden, or its return finished in another tab.
function stillValid(shop, cart) {
  if (shop.seen.has(cart.id)) return newCart();
  // The till stopped before this bill left the hold list, so it is still waiting there.
  if (cart.claim && !shop.seen.has(cart.claim)) return newCart();
  const lines = cart.lines.filter((line) => forSale(shop, line.variant));
  const customer = shop.customers[cart.customer] ? cart.customer : null;
  let back = cart.back;
  try {
    if (back) rules.returnValue(shop.sales.get(back.sale), back.lines);
  } catch {
    back = null;
  }
  return { ...cart, lines, customer, back, lostBack: cart.lostBack || Boolean(cart.back && !back) };
}

export function ShopProvider({ log, name, children }) {
  const [, refresh] = useReducer((n) => n + 1, 0);
  const [me, setMe] = useState(null);
  const [page, go] = useState('sell');
  const [message, setMessage] = useState(null);
  const [question, setQuestion] = useState(null);
  const [kept, keepCart] = useState(() => readCart(name));
  const isSaving = useRef(false);
  const says = useRef();
  const cart = stillValid(log.shop, kept);

  useEffect(() => log.listen(refresh), []);
  useEffect(() => {
    // A popover opened last sits above every dialog, so an error is never hidden behind a form.
    says.current.hidePopover();
    if (!message) return;
    says.current.showPopover();
    const timer = setTimeout(() => setMessage(null), message.undo ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [message]);

  const say = (text, kind = 'good', undo) => setMessage({ text, kind, undo });
  const ask = (details) => new Promise((answer) => setQuestion({ ...details, answer }));
  // For things that no button can undo.
  const sure = (title, text, yes) => ask({ kind: 'sure', title, text, yes });

  function setCart(change) {
    keepCart((old) => {
      const now = stillValid(log.shop, old);
      const next = typeof change === 'function' ? change(now) : { ...now, ...change };
      sessionStorage.setItem(cartKey(name), JSON.stringify(next));
      return next;
    });
  }

  // One save at a time. A second tap while the first one is saving does nothing.
  async function act(rule, input = {}, id) {
    if (isSaving.current) return null;
    isSaving.current = true;
    try {
      return await attempt(rule, input, id);
    } finally {
      isSaving.current = false;
    }
  }

  // Runs one rule. If it needs a manager or a yes, I ask and try again with the answer.
  async function attempt(rule, input, id) {
    try {
      return await log.run(rule, me, input, id);
    } catch (error) {
      if (!(error instanceof rules.NotAllowed)) {
        say('This was not saved. Check the space on this computer and try again.', 'bad');
        console.error(error);
        return null;
      }
      if (error.code === 'approval' && CAN_APPROVE.includes(rule) && !input.approvedBy) {
        const approvedBy = await ask({ kind: 'pin', text: error.message });
        return approvedBy ? attempt(rule, { ...input, approvedBy }, id) : null;
      }
      if (error.code === 'oversell' && !input.sellAnyway) {
        const yes = await ask({ kind: 'oversell', text: error.message });
        return yes ? attempt(rule, { ...input, sellAnyway: true }, id) : null;
      }
      say(error.message, 'bad');
      return null;
    }
  }

  const allowed = (action) => rules.can(log.shop, me, action);
  const value = { log, shop: log.shop, name, me, setMe, page, go, cart, setCart, act, say, sure, allowed };
  const finish = (answer) => {
    question.answer(answer);
    setQuestion(null);
  };

  return html`<${Shop.Provider} value=${value}>
    ${children}
    ${question?.kind === 'pin' && html`<${Sheet} title="Manager PIN" onClose=${() => finish(null)}>
      <p class="quiet">${question.text}</p>
      <${PinPad} people=${Object.values(log.shop.staff).filter((s) => s.role !== 'cashier')} onDone=${finish} />
    <//>`}
    ${question?.kind === 'sure' && html`<${Sheet} title=${question.title} onClose=${() => finish(false)}>
      <p>${question.text}</p>
      <div class="row end">
        <button class="plain" onClick=${() => finish(false)}>Go back</button>
        <button class="main" onClick=${() => finish(true)}>${question.yes}</button>
      </div>
    <//>`}
    ${question?.kind === 'oversell' && html`<${Sheet} title="Is it in your hand?" onClose=${() => finish(false)}>
      <p>${question.text} If you have the piece, I will correct the count and sell it.</p>
      <div class="row end">
        <button class="plain" onClick=${() => finish(false)}>Go back</button>
        <button class="main" onClick=${() => finish(true)}>Correct and sell</button>
      </div>
    <//>`}
    <div class="says" popover="manual" ref=${says} role="status" aria-live="polite">
      ${message && html`<div class=${`say ${message.kind}`} key=${message.text}>
        ${message.text}
        ${message.undo && html`<button onClick=${() => { message.undo(); setMessage(null); }}>Undo</button>`}
      </div>`}
    </div>
  <//>`;
}

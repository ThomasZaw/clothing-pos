import { createContext, html, useContext, useEffect, useReducer, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { Sheet } from './parts.js';
import { PinPad } from './pin.js';

const Shop = createContext();
export const useShop = () => useContext(Shop);
export const newCart = () => ({ id: crypto.randomUUID(), lines: [], customer: null, off: null, back: null });

// These rules can go on after a manager types a PIN.
const CAN_APPROVE = [rules.sale, rules.aside, rules.asideCancel, rules.product];

function readCart(key) {
  try {
    const cart = JSON.parse(localStorage.getItem(key));
    return Array.isArray(cart?.lines) ? cart : newCart();
  } catch {
    return newCart();
  }
}

// A bill can wait here for hours. Meanwhile an item may be hidden, or its return finished in another tab.
function stillValid(shop, cart) {
  const lines = cart.lines.filter((line) => shop.variants[line.variant]?.active);
  const customer = shop.customers[cart.customer] ? cart.customer : null;
  let back = cart.back;
  try {
    if (back) rules.returnValue(shop.sales.get(back.sale), back.lines);
  } catch {
    back = null;
  }
  return { ...cart, lines, customer, back };
}

export function ShopProvider({ log, name, children }) {
  const [, refresh] = useReducer((n) => n + 1, 0);
  const [me, setMe] = useState(null);
  const [page, go] = useState('sell');
  const [message, setMessage] = useState(null);
  const [question, setQuestion] = useState(null);
  const cartKey = `${name}-cart`;
  const [kept, keepCart] = useState(() => readCart(cartKey));
  const cart = stillValid(log.shop, kept);

  useEffect(() => log.listen(refresh), []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), message.undo ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [message]);

  const say = (text, kind = 'good', undo) => setMessage({ text, kind, undo });
  const ask = (details) => new Promise((answer) => setQuestion({ ...details, answer }));

  function setCart(change) {
    keepCart((old) => {
      const next = typeof change === 'function' ? change(old) : { ...old, ...change };
      localStorage.setItem(cartKey, JSON.stringify(next));
      return next;
    });
  }

  // Runs one rule. If it needs a manager or a yes, I ask and try again with the answer.
  async function act(rule, input = {}, id) {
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
        return approvedBy ? act(rule, { ...input, approvedBy }, id) : null;
      }
      if (error.code === 'oversell' && !input.sellAnyway) {
        const yes = await ask({ kind: 'oversell', text: error.message });
        return yes ? act(rule, { ...input, sellAnyway: true }, id) : null;
      }
      say(error.message, 'bad');
      return null;
    }
  }

  const allowed = (action) => rules.can(log.shop, me, action);
  const value = { log, shop: log.shop, name, me, setMe, page, go, cart, setCart, act, say, allowed };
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
    ${question?.kind === 'oversell' && html`<${Sheet} title="Is it in your hand?" onClose=${() => finish(false)}>
      <p>${question.text} If you have the piece, I will correct the count and sell it.</p>
      <div class="row end">
        <button class="plain" onClick=${() => finish(false)}>Go back</button>
        <button class="main" onClick=${() => finish(true)}>Correct and sell</button>
      </div>
    <//>`}
    <div class="says" role="status" aria-live="polite">
      ${message && html`<div class=${`say ${message.kind}`} key=${message.text}>
        ${message.text}
        ${message.undo && html`<button onClick=${() => { message.undo(); setMessage(null); }}>Undo</button>`}
      </div>`}
    </div>
  <//>`;
}

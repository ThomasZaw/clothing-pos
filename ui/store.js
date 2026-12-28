import { createContext, html, useContext, useEffect, useReducer, useRef, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { startOfDay } from '../engine/reports.js';
import { forSale } from '../engine/state.js';
import { Ks, many, Sheet, variantName } from './parts.js';
import { PinPad } from './pin.js';

const Shop = createContext();
export const useShop = () => useContext(Shop);
// id changes when a bill comes back from hold. bill never does, so wallet money that is already in stays with it.
export const newCart = () => ({ id: crypto.randomUUID(), bill: crypto.randomUUID(), lines: [], customer: null, off: null, back: null, claim: null });

// These rules can go on after a manager or an owner types a PIN.
const CAN_APPROVE = [rules.sale, rules.partBack, rules.aside, rules.asideCancel, rules.customer, rules.close,
  rules.expense, rules.receive, rules.paySupplier];

// Each window has its own open bill, so two people never pay for the same one.
const cartKey = (name) => `${name}-bill`;
function readCart(name) {
  try {
    const cart = JSON.parse(sessionStorage.getItem(cartKey(name)));
    return Array.isArray(cart?.lines) ? { ...newCart(), ...cart } : newCart();
  } catch {
    return newCart();
  }
}

// Long work, like a count, stays in this window when somebody opens another page, locks the till or loads it again.
export function useKept(what, first) {
  const { name } = useShop();
  const key = `${name}-${what}`;
  const [value, setValue] = useState(() => JSON.parse(sessionStorage.getItem(key)) ?? first());
  const keep = (next) => {
    sessionStorage.setItem(key, JSON.stringify(next));
    setValue(next);
  };
  return [value, keep];
}

// After a backup or a fresh sample, the open bill and the open count belong to a shop that is gone.
export function startOver(name) {
  Object.keys(sessionStorage).filter((key) => key.startsWith(`${name}-`)).forEach((key) => sessionStorage.removeItem(key));
  location.reload();
}

// A bill can wait here for hours. Meanwhile an item may be hidden, or its return finished in another tab.
function stillValid(shop, cart) {
  if (shop.seen.has(cart.id) || shop.bills[cart.bill]?.isPaid) return newCart();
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
  // One sign-in is one session. After a lock nothing from the old one may be saved, even for the same person.
  const [session, setSession] = useState({ me: null });
  const latest = useRef(session);
  const { me } = session;
  const [page, go] = useState('sell');
  const [message, setMessage] = useState(null);
  const [question, setQuestion] = useState(null);
  const asked = useRef(null);
  const [kept, keepCart] = useState(() => readCart(name));
  const isSaving = useRef(false);
  const says = useRef();
  const cart = stillValid(log.shop, kept);

  useEffect(() => log.listen(refresh), []);
  // "Today" on an open screen must not stay yesterday.
  useEffect(() => {
    let timer;
    const atMidnight = () => {
      timer = setTimeout(() => { refresh(); atMidnight(); }, startOfDay(startOfDay() + 1.5 * 24 * 60 * 60 * 1000) - Date.now() + 500);
    };
    atMidnight();
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    // A popover opened last sits above every dialog, so an error is never hidden behind a form.
    says.current.hidePopover();
    if (!message) return;
    says.current.showPopover();
    const timer = setTimeout(() => setMessage(null), message.undo ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [message]);

  const say = (text, kind = 'good', undo) => setMessage({ text, kind, undo });
  function setMe(id) {
    // An open question belongs to the person who was here. Locking answers it with no.
    finish(null);
    latest.current = { me: id };
    setSession(latest.current);
  }
  const isGone = () => session !== latest.current;
  const show = (next) => {
    asked.current = next;
    setQuestion(next);
  };
  const ask = (details) => (isGone() ? Promise.resolve(null) : new Promise((answer) => show({ ...details, answer })));
  function finish(answer) {
    asked.current?.answer(answer);
    show(null);
  }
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
    // This runs right before the record is written, when nobody else can write.
    const stillHere = (...form) => {
      if (isGone()) throw new rules.NotAllowed('The till was locked, so nothing was saved.');
      return rule(...form);
    };
    try {
      return await log.run(stillHere, me, input, id);
    } catch (error) {
      if (!(error instanceof rules.NotAllowed)) {
        say('This was not saved. Check the space on this computer and try again.', 'bad');
        console.error(error);
        return null;
      }
      // One bill can need a manager first and an owner after. I ask until the person is allowed.
      if (error.code === 'approval' && CAN_APPROVE.includes(rule)) {
        const people = Object.values(log.shop.staff).filter((s) => rules.can(log.shop, s.id, error.action));
        const approvedBy = await ask({ kind: 'pin', text: error.message, people });
        return approvedBy ? attempt(rule, { ...input, approvedBy }, id) : null;
      }
      if (error.code === 'oversell') {
        const yes = await ask({ kind: 'oversell', list: error.list });
        return yes ? attempt(rule, { ...input, sellAnyway: error.list }, id) : null;
      }
      say(error.message, 'bad');
      return null;
    }
  }

  const allowed = (action) => rules.can(log.shop, me, action);
  const value = { log, shop: log.shop, name, me, setMe, page, go, cart, setCart, act, say, sure, allowed };
  const nameOf = (id) => `${log.shop.products[log.shop.variants[id].product].name}, ${variantName(log.shop.variants[id])}`;

  return html`<${Shop.Provider} value=${value}>
    ${children}
    ${question?.kind === 'pin' && html`<${Sheet} title=${question.people.some((s) => s.role === 'manager') ? 'Manager PIN' : 'Owner PIN'} onClose=${() => finish(null)}>
      <p class="quiet">${question.text}</p>
      <${PinPad} people=${question.people} onDone=${finish} />
    <//>`}
    ${question?.kind === 'sure' && html`<${Sheet} title=${question.title} onClose=${() => finish(false)}>
      <p>${question.text}</p>
      <div class="row end">
        <button class="plain" onClick=${() => finish(false)}>Go back</button>
        <button class="main" onClick=${() => finish(true)}>${question.yes}</button>
      </div>
    <//>`}
    ${question?.kind === 'oversell' && html`<${Sheet} title=${question.list.length > 1 ? 'Are they in your hand?' : 'Is it in your hand?'} onClose=${() => finish(false)}>
      <p>The system does not have enough of ${question.list.length > 1 ? 'these' : 'this'}. If you have ${many(question.list.reduce((n, l) => n + l.missing, 0), 'more piece')} in your hand, I will correct the count and sell.</p>
      <ul class="list">${question.list.map((l) => html`<li class="list-row flat" key=${l.variant}><span>${nameOf(l.variant)}<small>${l.missing} more than the system has</small></span>
        ${allowed('reports') && html`<b><${Ks} of=${l.value} /><small> at cost</small></b>`}</li>`)}</ul>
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

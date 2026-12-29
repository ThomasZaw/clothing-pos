import { html, useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { format, isMoneyText, plainDigits, typedMoney } from '../engine/money.js';
import { ICONS } from './icons.js';

export const cx = (...names) => names.filter(Boolean).join(' ');
export const Icon = ({ name }) =>
  html`<svg class="icon" viewBox="0 0 256 256" aria-hidden="true"><path d=${ICONS[name]} /></svg>`;
export const many = (n, one, more = `${one}s`) => `${format(n)} ${n === 1 ? one : more}`;
export const Ks = ({ of }) => html`<span class="ks">${format(of)}<small> Ks</small></span>`;

const words = (options) => {
  const formatter = new Intl.DateTimeFormat('en-GB', options);
  return (at) => formatter.format(at);
};
export const dayName = words({ weekday: 'short', day: 'numeric', month: 'short' });
export const clock = words({ hour: 'numeric', minute: '2-digit', hour12: true });
export const fullDate = words({ day: 'numeric', month: 'long', year: 'numeric' });

export const variantName = ({ colourName, size }) => `${colourName}, ${size}`;
export const Photo = ({ of, alt = '' }) => html`<img class="photo" src=${of} alt=${alt} loading="lazy" />`;

// The browser's own dialog traps focus and closes with Escape, so I don't write that myself.
export function Sheet({ title, onClose, children, wide, side }) {
  const box = useRef();
  useEffect(() => {
    const dialog = box.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const outside = (event) => event.target === box.current && onClose();
  const cancel = (event) => {
    event.preventDefault();
    onClose();
  };
  return html`
    <dialog ref=${box} class=${cx('sheet', wide && 'wide', side && 'side')} aria-label=${title}
      onCancel=${cancel} onMouseDown=${outside}>
      <div class="sheet-in">
        <header class="sheet-top">
          <h2>${title}</h2>
          <button class="round" onClick=${onClose} aria-label="Close"><${Icon} name="close" /></button>
        </header>
        ${children}
      </div>
    </dialog>`;
}

export function Field({ label, hint, children }) {
  return html`<label class="field"><span>${label}</span>${children}${hint && html`<small>${hint}</small>`}</label>`;
}

export function Text({ label, value, onInput, hint, ...rest }) {
  return html`<${Field} label=${label} hint=${hint}>
    <input value=${value} onInput=${(e) => onInput(e.target.value)} autocomplete="off" ...${rest} />
  <//>`;
}

const NO_AMOUNT = 'Type only the amount, like 45,600.';

// Shows 45,600 while the value stays a plain number. Something wrong gives NaN, so no form can take it for zero. Give blank=${null} where an empty field must not mean zero.
export function Money({ label, value, onInput, hint, blank = 0, ...rest }) {
  const [text, setText] = useState('');
  const isWrong = !isMoneyText(text);
  const read = (e) => {
    const typed = e.target.value;
    // A minus or a letter is not guessed away.
    e.target.setCustomValidity(isMoneyText(typed) ? '' : NO_AMOUNT);
    setText(typed);
    if (!isMoneyText(typed)) return onInput(NaN);
    onInput(plainDigits(typed) ? typedMoney(typed) : blank);
  };
  const zero = value === 0 && blank === null ? '0' : '';
  // While someone types 45,600.00 the dot has to stay, or the next zero would make it ten times more.
  const isDotted = text.includes('.') && typedMoney(text) === value;
  const shown = isWrong || isDotted ? text : value ? format(value) : zero;
  return html`<${Field} label=${label} hint=${isWrong ? html`<b class="alert" role="alert">${NO_AMOUNT}</b>` : hint}>
    <input inputmode="numeric" class="number" value=${shown} placeholder=${blank === null ? '' : '0'} aria-invalid=${isWrong}
      onInput=${read} onBlur=${() => isWrong || setText('')} autocomplete="off" ...${rest} />
  <//>`;
}

export function Select({ label, value, onChange, options }) {
  return html`<${Field} label=${label}>
    <select value=${value} onChange=${(e) => onChange(e.target.value)}>
      ${options.map(([id, name]) => html`<option value=${id} selected=${id === value}>${name}</option>`)}
    </select>
  <//>`;
}

// A row of choices where one is always on.
export function Pick({ label, value, onPick, options, small }) {
  return html`<div class=${cx('pick', small && 'small')} role="group" aria-label=${label}>
    ${options.map(([id, name]) => html`
      <button type="button" aria-pressed=${id === value} onClick=${() => onPick(id)}>${name}</button>`)}
  </div>`;
}

// null means nobody answered yet. It shows a small line, and minus turns it into a real zero.
export function Stepper({ value, onChange, min = 0, max = 999, label }) {
  return html`<div class="stepper" role="group" aria-label=${label}>
    <button type="button" disabled=${value !== null && value <= min} onClick=${() => onChange(value === null ? 0 : value - 1)} aria-label=${`One less, ${label}`}>
      <${Icon} name="minus" /></button>
    <output>${value ?? '-'}</output>
    <button type="button" disabled=${value >= max} onClick=${() => onChange((value ?? 0) + 1)} aria-label=${`One more, ${label}`}>
      <${Icon} name="plus" /></button>
  </div>`;
}

export const NOTES = [10000, 5000, 1000, 500, 200, 100, 50];

export const Empty = ({ title, children }) =>
  html`<div class="empty"><p class="empty-title">${title}</p>${children && html`<p>${children}</p>`}</div>`;

// Counts up or down to the new amount, so the eye sees that something changed.
export function Rolling({ of }) {
  const [shown, setShown] = useState(of);
  const from = useRef(of);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) {
      from.current = of;
      return setShown(of);
    }
    const start = performance.now();
    const first = from.current;
    let frame;
    const step = (now) => {
      const t = Math.min(1, (now - start) / 260);
      from.current = Math.round(first + (of - first) * (1 - (1 - t) ** 3));
      setShown(from.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [of]);
  return html`<${Ks} of=${shown} />`;
}

// A USB scanner types very fast and ends with Enter. A person cannot type six letters that quickly.
export function useScanner(onCode) {
  const latest = useRef();
  latest.current = onCode;
  useEffect(() => {
    let text = '';
    let last = 0;
    const listen = (event) => {
      if (document.querySelector('dialog[open]')) return;
      const isFast = event.timeStamp - last < 50;
      last = event.timeStamp;
      if (event.key === 'Enter') {
        if (isFast && text.length >= 6) {
          event.preventDefault();
          event.stopPropagation();
          latest.current(text);
        }
        text = '';
      } else if (event.key.length === 1) text = isFast ? text + event.key : event.key;
    };
    addEventListener('keydown', listen, true);
    return () => removeEventListener('keydown', listen, true);
  }, []);
}

import { html, useLayoutEffect, useRef, useState } from '../vendor/preact-htm.js';
import { cx, Icon } from './parts.js';

// People choose nothing first: the PIN already says who they are.
export function PinPad({ people, onDone }) {
  const pin = useRef('');
  const [length, setLength] = useState(0);
  const [wrong, setWrong] = useState(false);

  // The digits live in a ref, so somebody who types very fast never loses one.
  const change = (next) => {
    pin.current = next;
    setLength(next.length);
  };
  function add(digit) {
    if (pin.current.length === 4) return;
    setWrong(false);
    change(pin.current + digit);
    if (pin.current.length < 4) return;
    const person = people.find((p) => p.active && p.pin === pin.current);
    if (person) return onDone(person.id);
    setWrong(true);
    setTimeout(() => change(''), 350);
  }
  const remove = () => change(pin.current.slice(0, -1));

  useLayoutEffect(() => {
    const type = ({ key }) => (/^\d$/.test(key) ? add(key) : key === 'Backspace' && remove());
    addEventListener('keydown', type);
    return () => removeEventListener('keydown', type);
  });

  return html`<div class="pinpad">
    <div class=${cx('pin-dots', wrong && 'wrong')} aria-hidden="true">
      ${[0, 1, 2, 3].map((i) => html`<i class=${cx(i < length && 'on')} />`)}
    </div>
    <p class="pin-text" role="status">${wrong ? 'That PIN is not right. Try again.' : html`<span class="hidden">${length} of 4 numbers</span>`}</p>
    <div class="keys">
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => html`<button onClick=${() => add(String(n))}>${n}</button>`)}
      <span />
      <button onClick=${() => add('0')}>0</button>
      <button onClick=${remove} aria-label="Remove one number"><${Icon} name="back" /></button>
    </div>
  </div>`;
}

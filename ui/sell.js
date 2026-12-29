import { html, useEffect, useMemo, useRef, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { forSale, priceOf, stockOf } from '../engine/state.js';
import { Bill, waitingBills } from './bill.js';
import { Chooser, SizeButtons, ColourPick, useChoice } from './chooser.js';
import { cx, Empty, Icon, Ks, many, Photo, Rolling, useScanner, variantName } from './parts.js';
import { Pay } from './pay.js';
import { useShop } from './store.js';

const variantsOf = (shop, product) =>
  Object.values(shop.variants).filter((v) => v.product === product.id && v.active);

export function useAdd() {
  const { cart, setCart, hasMoney, shop, say } = useShop();
  return (variant) => {
    if (hasMoney()) return;
    const inCart = cart.lines.find((l) => l.variant === variant.id)?.qty ?? 0;
    setCart((old) => {
      const same = old.lines.find((l) => l.variant === variant.id);
      const lines = same
        ? old.lines.map((l) => (l === same ? { ...l, qty: l.qty + 1 } : l))
        : [...old.lines, { variant: variant.id, qty: 1, off: null }];
      return { ...old, lines };
    });
    const { shop: floor, store } = stockOf(shop, variant.id);
    if (inCart >= floor + store) say('The system shows none left. Check that you really have it.', 'bad');
    else if (inCart >= floor) say('Get this one from the storeroom.');
  };
}

function search(shop, text, group) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return Object.values(shop.products).filter((product) => {
    if (!product.active || !variantsOf(shop, product).length || (group && !words.length && product.group !== group)) return false;
    const about = [product.name, product.group, ...variantsOf(shop, product).map((v) => v.colourName)];
    const all = about.join(' ').toLowerCase();
    return words.every((word) => all.includes(word));
  });
}

export function Sell() {
  const { shop, cart, say } = useShop();
  const { look } = shop.settings;
  const [text, setText] = useState('');
  const [group, setGroup] = useState('');
  const [open, setOpen] = useState(null);
  const [paying, setPaying] = useState(false);
  const [billOpen, setBillOpen] = useState(false);
  const add = useAdd();
  usePhoneBill(billOpen, () => setBillOpen(false));

  const products = search(shop, text, group);
  const groups = [...new Set(Object.values(shop.products).map((p) => p.group))];
  const pieces = cart.lines.reduce((n, l) => n + l.qty, 0);
  const due = rules.dueOf(shop, cart);
  // On a phone this bar is the only way to a bill on hold.
  const held = waitingBills(shop, cart).length;

  function scan(code) {
    const variant = Object.values(shop.variants).find((v) => v.code === code && forSale(shop, v.id));
    if (!variant) return say(`No item has the barcode ${code}.`, 'bad');
    add(variant);
    setText('');
  }
  useScanner(scan);

  // Enter in the search field works like a scan, or takes the only item found.
  function enter(event) {
    event.preventDefault();
    if (/^\d{6,}$/.test(text)) return scan(text);
    if (products.length === 1) choose(products[0]);
  }
  function choose(product) {
    const variants = variantsOf(shop, product);
    if (variants.length > 1) return setOpen(product);
    add(variants[0]);
    setText('');
  }

  const View = { cloth: Showcase, scan: FastList }[look] ?? Grid;
  return html`
    <div class="sell">
      <section class="goods" aria-label="Clothes">
        <form class="find" onSubmit=${enter} role="search">
          <${Icon} name=${look === 'scan' ? 'scan' : 'search'} />
          <input value=${text} onInput=${(e) => setText(e.target.value)} placeholder="Search or scan"
            aria-label="Search or scan" autocomplete="off" />
          ${text && html`<button type="button" class="round" onClick=${() => setText('')} aria-label="Clear">
            <${Icon} name="close" /></button>`}
        </form>
        <nav class="groups" aria-label="Groups">
          ${['', ...groups].map((name) => html`
            <button aria-pressed=${group === name && !text} onClick=${() => { setGroup(name); setText(''); }}>
              ${name || 'All'}</button>`)}
        </nav>
        ${products.length
          ? html`<${View} products=${products} onChoose=${choose} />`
          : text || group ? html`<${Empty} title="Nothing matches">Try a shorter word, or scan the tag.<//>`
            : html`<${Empty} title="No clothes yet">The owner adds the first item in Setup, under Items.<//>`}
      </section>
      <${Bill} open=${billOpen} onClose=${() => setBillOpen(false)} onPay=${() => setPaying(true)} />
      ${pieces > 0 || cart.back || held ? html`
        <button class="bill-bar" onClick=${() => setBillOpen(true)}>
          <span>${pieces || !held ? many(pieces, 'piece') : `${held} on hold`}</span>
          <b>${due < 0 && 'Back '}<${Rolling} of=${Math.abs(due)} /></b>
          <span>See the bill</span>
        </button>` : null}
      ${open && html`<${Chooser} product=${open} variants=${variantsOf(shop, open)} onAdd=${add}
        onClose=${() => setOpen(null)} />`}
      ${paying && html`<${Pay} onClose=${() => { setPaying(false); setBillOpen(false); }} />`}
    </div>`;
}

// On a phone the bill covers the clothes and the menu. The keyboard must stay on the bill then, and come back after.
function usePhoneBill(isOpen, close) {
  useEffect(() => {
    if (!isOpen || !matchMedia('(max-width: 860px)').matches) return;
    const covered = document.querySelectorAll('.menu, .goods, .bill-bar');
    const before = document.activeElement;
    const set = (isCovered) => covered.forEach((part) => (part.inert = isCovered));
    const escape = (event) => event.key === 'Escape' && !document.querySelector('dialog[open]') && close();
    set(true);
    document.querySelector('.bill .only-phone').focus();
    addEventListener('keydown', escape);
    return () => {
      set(false);
      removeEventListener('keydown', escape);
      before?.focus();
    };
  }, [isOpen]);
}

function Price({ product }) {
  if (!product.salePrice) return html`<span class="price"><${Ks} of=${product.price} /></span>`;
  return html`<span class="price"><s>${product.price.toLocaleString('en')}</s> <em><${Ks} of=${product.salePrice} /></em></span>`;
}

function Grid({ products, onChoose }) {
  const { shop } = useShop();
  return html`<ul class="grid">
    ${products.map((product, i) => {
      const variants = variantsOf(shop, product);
      const colours = [...new Map(variants.map((v) => [v.colour, v])).values()];
      const left = variants.reduce((n, v) => n + stockOf(shop, v.id).free, 0);
      const hero = colours[i % colours.length];
      return html`<li key=${product.id}>
        <button class=${cx('tile', !left && 'gone')} style=${`--dye:${hero.hex}`} onClick=${() => onChoose(product)}>
          <${Photo} of=${hero.photo} />
          <span class="tile-name">${product.name}</span>
          <${Price} product=${product} />
          ${left === 0 && html`<span class="tile-note">None left</span>`}
          ${left > 0 && left <= 3 && html`<span class="tile-note">${left} left</span>`}
        </button>
      </li>`;
    })}
  </ul>`;
}

// Silk is sold one piece at a time, so the piece gets the whole table.
function Showcase({ products }) {
  const { shop } = useShop();
  const [id, setId] = useState(products[0].id);
  const product = products.find((p) => p.id === id) ?? products[0];
  const list = useRef();
  const move = (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (products.indexOf(product) + step + products.length) % products.length;
    setId(products[next].id);
    list.current.children[next].firstElementChild.focus();
  };
  return html`<div class="showcase">
    <ul class="names" ref=${list} onKeyDown=${move}>
      ${products.map((p) => html`<li key=${p.id}>
        <button aria-pressed=${p === product} onClick=${() => setId(p.id)}>
          <span>${p.name}</span><${Price} product=${p} />
        </button>
      </li>`)}
    </ul>
    <${Stage} key=${product.id} product=${product} variants=${variantsOf(shop, product)} />
  </div>`;
}

function Stage({ product, variants }) {
  const add = useAdd();
  const { colours, colour, setColour, sizes } = useChoice(variants);
  return html`<div class="stage">
    <div class="table"><${Photo} key=${colour.colour} of=${colour.photo} alt=${`${product.name}, ${colour.colourName}`} /></div>
    <div class="stage-side">
      <p class="stage-price"><${Ks} of=${priceOf(product)} /></p>
      ${colours.length > 1 && html`<${ColourPick} colours=${colours} value=${colour} onPick=${setColour} />`}
      <${SizeButtons} sizes=${sizes} onPick=${add} />
    </div>
  </div>`;
}

// The outlet counter: type two letters, use the arrows, press Shift and Enter. The list is every size, not every product.
function FastList({ products }) {
  const { shop } = useShop();
  const add = useAdd();
  const rows = useMemo(
    () => products.flatMap((product) => variantsOf(shop, product).map((variant) => ({ product, variant }))),
    [products.map((p) => p.id).join(), shop.seen.size],
  );
  const [at, setAt] = useState(0);
  const body = useRef();
  // A new list starts at the top, or Enter would add a row nobody looked at.
  useEffect(() => setAt(0), [products.map((p) => p.id).join()]);
  useEffect(() => {
    const keys = (event) => {
      // Only here, in the search field, or when nothing is chosen at all. The bill and the menu have their own keys.
      const { target } = event;
      if (document.querySelector('dialog[open]') || !(target === document.body || target.closest('.goods'))) return;
      const row = (i) => body.current.children[i]?.querySelector('button');
      // The row with the focus comes first, also when Tab went there. The mark follows it (onFocus below).
      const focused = [...body.current.children].indexOf(target.closest('tr'));
      const here = focused < 0 ? at : focused;
      const inList = (i) => Math.max(0, Math.min(rows.length - 1, i));
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) {
        event.preventDefault();
        // The first press only goes to the marked row, so a screen reader says every row before it can be added.
        const next = inList(here + (target.tagName === 'INPUT' ? 0 : step));
        setAt(next);
        row(next)?.focus();
      }
      // Typing goes on in the search field, so the hands never leave the keys.
      if (body.current.contains(target) && !event.ctrlKey && !event.metaKey && (event.key.length === 1 && event.key !== ' ' || event.key === 'Backspace')) {
        document.querySelector('.goods .find input').focus();
      }
      if (event.key === 'Insert' || (event.key === 'Enter' && event.shiftKey)) {
        event.preventDefault();
        if (rows[here]) add(rows[here].variant);
      }
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  });
  return html`
    <div class="fast">
      <table>
        <thead><tr><th>Barcode</th><th>Item</th><th>Left</th><th>Price</th></tr></thead>
        <tbody ref=${body}>
          ${rows.map(({ product, variant }, i) => {
            const { free } = stockOf(shop, variant.id);
            return html`<tr key=${variant.id} class=${cx(i === at && 'at', !free && 'gone')} onClick=${() => { setAt(i); add(variant); }}>
              <td>${variant.code}</td>
              <td><button onFocus=${() => setAt(i)}>${product.name} <span>${variantName(variant)}</span></button></td>
              <td>${free}</td>
              <td>${priceOf(product).toLocaleString('en')}</td>
            </tr>`;
          })}
        </tbody>
      </table>
    </div>
    <p class="keys-help"><kbd>↑</kbd><kbd>↓</kbd> choose <kbd>Shift</kbd><kbd>Enter</kbd> add <kbd>F9</kbd> pay</p>`;
}

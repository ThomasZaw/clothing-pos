import { Component, html, render, useEffect } from '../vendor/preact-htm.js';
import { openShop } from '../engine/log.js';
import { SHOPS } from '../shops/index.js';
import { sampleRecords } from '../shops/sample.js';
import { Books } from './books.js';
import { cx, Icon } from './parts.js';
import { People } from './people.js';
import { PinPad } from './pin.js';
import { Sales } from './sales.js';
import { Sell } from './sell.js';
import { Setup } from './setup.js';
import { Stock } from './stock.js';
import { ShopProvider, startOver, useShop } from './store.js';

const PAGES = {
  sell: ['Sell', Sell],
  sales: ['Receipts', Sales],
  stock: ['Stock', Stock],
  people: ['People', People],
  money: ['Money', Books],
  setup: ['Setup', Setup],
};
const LOCK_AFTER = 10 * 60 * 1000;

// If one page breaks, the till must not freeze with a customer waiting.
class Safe extends Component {
  state = {};
  componentDidCatch(error) {
    console.error(error);
    this.setState({ broken: true });
  }
  render({ children, name }, { broken }) {
    if (!broken) return children;
    return html`<div class="page"><h1>This page had a problem</h1>
      <p>Everything you saved is safe. Load the page again to go on.</p>
      <div class="row"><button class="main" onClick=${() => location.reload()}>Load again</button>
        <button class="second" onClick=${() => startOver(name)}>Empty the open bill and load again</button></div></div>`;
  }
}

function App() {
  const { shop, me, setMe, page, go, name: id } = useShop();
  const { look, name } = shop.settings;
  const [, Page] = PAGES[page];

  useEffect(() => {
    document.documentElement.dataset.look = look;
    document.title = name;
    const colour = getComputedStyle(document.documentElement).getPropertyValue('--menu');
    document.querySelector('meta[name=theme-color]').content = colour.trim();
  }, [look, name]);

  // The owner can switch a person off while they are signed in here.
  const isMissing = me && !shop.staff[me]?.active;
  useEffect(() => void (isMissing && setMe(null)), [isMissing]);

  // An open till is an open drawer. It locks itself when nobody touches it.
  useEffect(() => {
    let timer;
    const again = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setMe(null), LOCK_AFTER);
    };
    ['pointerdown', 'keydown'].forEach((type) => addEventListener(type, again));
    again();
    return () => {
      clearTimeout(timer);
      ['pointerdown', 'keydown'].forEach((type) => removeEventListener(type, again));
    };
  }, []);

  if (!shop.staff[me]?.active) return html`<${Lock} />`;
  return html`<div class="app">
    <nav class="menu" aria-label="Main">
      <p class="mark" aria-hidden="true">${name}</p>
      ${Object.entries(PAGES).map(([key, [title]]) => html`
        <button aria-current=${page === key ? 'page' : null} onClick=${() => go(key)}>${title}</button>`)}
      <button class="who" onClick=${() => setMe(null)} aria-label=${`Lock. ${shop.staff[me].name} is signed in`}>
        <${Icon} name="lock" /><span>${shop.staff[me].name}</span></button>
    </nav>
    <main key=${page}><${Safe} name=${id}><${Page} /><//></main>
  </div>`;
}

function Lock() {
  const { shop, setMe, name } = useShop();
  const people = Object.values(shop.staff);
  return html`<main class=${cx('lock')}>
    <h1>${shop.settings.name}</h1>
    <p>Type your PIN to start.</p>
    <${PinPad} people=${people} onDone=${setMe} />
    ${SHOPS[name] && html`<p class="quiet demo-pins">Sample shop. Owner 1111, manager 2222, cashier 3333.</p>`}
  </main>`;
}

async function start() {
  const root = document.querySelector('#app');
  const wanted = new URLSearchParams(location.search).get('shop');
  // "mine" is the real shop from start.html. It never gets sample data.
  const name = SHOPS[wanted] || wanted === 'mine' ? wanted : 'hnin-lane';
  try {
    const log = await openShop(`zx-pos-${name}`, () => startOver(name));
    if (log.isEmpty() && !SHOPS[name]) return location.replace('start.html');
    if (log.isEmpty()) await log.begin(sampleRecords(SHOPS[name]));
    // Ask the browser not to clean up our records when the disk is full.
    navigator.storage?.persist?.();
    // The look must be there before the first screen, or a dark shop flashes white.
    document.documentElement.dataset.look = log.shop.settings.look;
    render(html`<${Safe} name=${name}><${ShopProvider} log=${log} name=${name}><${App} /><//><//>`, root);
  } catch (error) {
    console.error(error);
    root.textContent = 'The shop could not open. Close other tabs of this shop and load the page again.';
  }
  navigator.serviceWorker?.register('offline.js');
}
start();

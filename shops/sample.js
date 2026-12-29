import { startOfDay } from '../engine/reports.js';
import { apply, balance, emptyShop, openDay, stockOf, variantId } from '../engine/state.js';
import * as rules from '../engine/rules.js';
import { COLOURS, GARMENTS, photoOf } from './garments.js';

// Makes about ten weeks of believable history for a sample shop.
// It uses the real rules, so the sample can never show something the app would refuse.

const HOUR = 60 * 60 * 1000;
const DAYS = 70;

// The same seed gives the same shop, which makes screenshots and tests repeatable.
function dice(seed) {
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  const upTo = (n) => Math.floor(next() * n);
  return { next, upTo, pick: (list) => list[upTo(list.length)] };
}

const STAFF = [
  { id: 'thida', name: 'Thida', role: 'owner', pin: '1111', active: true },
  { id: 'min-khant', name: 'Min Khant', role: 'manager', pin: '2222', active: true },
  { id: 'su-su', name: 'Su Su', role: 'cashier', pin: '3333', active: true },
];
const CUSTOMERS = ['Su Su Hlaing', 'Ko Min Thu', 'Daw Khin Mar', 'May Thet Noe', 'Ko Zaw Lin', 'Ei Phyu',
  'Nang Mo Hom', 'U Tin Oo', 'Hsu Myat', 'Ko Pyae Phyo', 'Daw Nwe Nwe', 'Yoon Wadi'];
const SUPPLIERS = [
  { id: 'inle', name: 'Inle Weaving Group', phone: '09 770 002 101' },
  { id: 'hlaing', name: 'Hlaing Garment Workshop', phone: '09 770 002 102' },
];

export function productFrom([garment, name, group, price], index, ages) {
  const { colours, sizes } = GARMENTS[garment];
  const own = ages && sizes.length > 1 ? GARMENTS.kidtee.sizes : sizes;
  const variants = colours.flatMap((colour, c) =>
    own.map((size, s) => ({
      id: variantId(garment, colour, size),
      colour,
      colourName: COLOURS[colour][0],
      hex: COLOURS[colour][1],
      photo: photoOf(garment, colour),
      size,
      code: `20${String(index + 11)}${c + 1}${String(s + 1).padStart(2, '0')}`,
      active: true,
    })),
  );
  return { id: garment, name, group, price, salePrice: 0, active: true, variants };
}

export function sampleRecords(shopInfo, now = Date.now()) {
  const { next, upTo, pick } = dice(shopInfo.settings.name.length * 7919 + 48);
  const shop = emptyShop();
  const records = [];
  const costOf = Object.fromEntries(shopInfo.items.map(([id, , , , cost]) => [id, cost]));
  const taken = shopInfo.settings.ways;
  const ways = ['cash', 'cash', 'cash', 'kbz', 'kbz', 'kbz', 'wave', 'card'].filter((way) => taken.includes(way));
  const pay = (way, amount) => (way === 'cash' ? { way, given: amount } : { way, amount });

  function run(rule, by, input, at) {
    const id = `sample-${records.length + 1}`;
    const record = { id, at: Math.round(at), by, ...rule(shop, by, input) };
    records.push(record);
    apply(shop, record);
    return id;
  }

  const morning = (daysAgo) => {
    const day = new Date(now);
    day.setDate(day.getDate() - daysAgo);
    return day.setHours(9, 30, 0, 0);
  };

  function setUp(at) {
    run(rules.settings, 'thida', shopInfo.settings, at);
    STAFF.forEach((person) => run(rules.staff, 'thida', person, at));
    SUPPLIERS.forEach((s) => run(rules.supplier, 'thida', s, at));
    CUSTOMERS.forEach((name, i) =>
      run(rules.customer, 'thida', { id: `c${i + 1}`, name, phone: `0977100${1001 + i}` }, at));
    shopInfo.items.forEach((item, i) =>
      run(rules.product, 'thida', productFrom(item, i, shopInfo.ages), at));
    const stock = Object.values(shop.variants).flatMap(({ id, product }) => [
      { variant: id, place: 'shop', qty: 3 + upTo(3), cost: costOf[product] },
      { variant: id, place: 'store', qty: 2 + upTo(5), cost: costOf[product] },
    ]);
    run(rules.start, 'thida', { stock, money: { cash: 200000, ...(taken.includes('kbz') && { kbz: 850000 }), bank: 6500000 } }, at);
  }

  const onFloor = () =>
    Object.values(shop.variants).filter((v) => stockOf(shop, v.id).free > 0);

  function sell(at) {
    const shelf = onFloor();
    if (!shelf.length) return;
    const chosen = new Map();
    const howMany = pick([1, 1, 2, 2, 3]);
    while (chosen.size < Math.min(howMany, shelf.length)) {
      // Choosing the lower of two numbers makes some items more popular, as in a real shop.
      const variant = shelf[Math.min(upTo(shelf.length), upTo(shelf.length))];
      chosen.set(variant.id, { variant: variant.id, qty: 1 });
    }
    const cart = {
      lines: [...chosen.values()],
      customer: next() < 0.45 ? `c${1 + Math.min(upTo(12), upTo(12))}` : null,
      off: next() < 0.12 ? { kind: 'percent', value: 5 } : null,
    };
    const { total } = rules.priceCart(shop, cart);
    const way = pick(ways);
    const cash = { way, given: Math.ceil(total / 10000) * 10000 };
    const ref = String(100000 + upTo(900000));
    cart.payments = [way === 'cash' ? cash : { way, amount: total, ref }];
    return run(rules.sale, pick(['su-su', 'su-su', 'min-khant']), cart, at);
  }

  function exchangeOne(saleId, at) {
    const old = shop.sales.get(saleId);
    const [line] = old.lines;
    const back = { sale: saleId, lines: [{ index: 0, qty: 1 }], reason: 'Wrong size' };
    const other = onFloor().find((v) => v.product === shop.variants[line.variant].product && v.id !== line.variant);
    if (!other || stockOf(shop, other.id).free < 1) return;
    const lines = [{ variant: other.id, qty: 1 }];
    const cart = { back, lines, customer: old.customer, approvedBy: 'min-khant' };
    const due = rules.priceCart(shop, cart).total - rules.returnValue(old, back.lines)[0].credit;
    // The manager may give money back from the drawer, if this shop does that at all.
    if (due < 0 && !(taken.includes('cash') && rules.givesMoneyBack(shop.settings))) return;
    if (due) cart.payments = [taken.includes('cash') ? pay('cash', Math.max(0, Math.ceil(due / 1000) * 1000)) : pay(taken[0], due)];
    run(rules.sale, 'min-khant', cart, at);
  }

  function buyMore(at) {
    const low = Object.values(shop.variants).filter((v) => stockOf(shop, v.id).free <= 3);
    const mine = low.filter((v, i) => i % 5 !== 4).slice(0, 40);
    if (!mine.length) return;
    const lines = mine.map((v) => ({ variant: v.id, qty: 3 + upTo(4), cost: costOf[v.product] }));
    const order = run(rules.order, 'thida', { supplier: pick(SUPPLIERS).id, lines }, at);
    const got = lines.map((l, index) => ({ index, qty: l.qty }));
    const freight = 3000 + upTo(5) * 1000;
    run(rules.receive, 'thida', { order, lines: got, place: 'store', freight, freightFrom: 'cash' }, at + HOUR);
    const amount = Math.floor(shop.orders[order].owed * (next() < 0.7 ? 1 : 0.5));
    if (amount <= balance(shop, 'bank')) run(rules.paySupplier, 'thida', { order, amount, from: 'bank' }, at + 2 * HOUR);
  }

  function fillShelves(at) {
    const lines = Object.values(shop.variants)
      .filter((v) => stockOf(shop, v.id).shop < 2 && stockOf(shop, v.id).store > 0)
      .map((v) => ({ variant: v.id, qty: Math.min(2, stockOf(shop, v.id).store) }));
    if (lines.length) run(rules.move, 'su-su', { lines, from: 'store', to: 'shop' }, at);
  }

  function spend(date, at) {
    const pay = (kind, amount, from, note) =>
      amount <= balance(shop, from) && run(rules.expense, 'thida', { kind, amount, from, note }, at);
    if (date === 1) pay('rent', 1200000, 'bank', 'Shop rent');
    if (date === 28) pay('wages', 1450000, 'bank', 'Wages for two staff');
    if (date === 12) pay('power', 64000, taken.includes('kbz') ? 'kbz' : 'bank', 'Electricity bill');
    if (date % 9 === 0) pay('packing', 18000, 'cash', 'Paper bags');
  }

  function closeDay(at) {
    const cash = balance(shop, 'cash');
    const wrong = next() < 0.08 ? -pick([500, 1000, 2000]) : 0;
    const toBank = Math.max(0, Math.floor((cash - 200000) / 10000) * 10000);
    const note = wrong ? 'Gave too much change' : '';
    run(rules.close, 'min-khant', { day: openDay(shop).id, counted: cash + wrong, toBank, note }, at);
    const wallet = balance(shop, 'kbz') - 500000;
    if (wallet > 500000) run(rules.transfer, 'thida', { from: 'kbz', to: 'bank', amount: wallet }, at + 60000);
  }

  setUp(morning(DAYS) - HOUR);
  for (let ago = DAYS; ago >= 0; ago -= 1) {
    const today = ago === 0;
    // Today must look alive whenever someone opens the demo, even at six in the morning.
    // It never starts before midnight, or the open day would belong to yesterday.
    const start = today ? Math.max(startOfDay(now), now - 5 * HOUR) : morning(ago);
    const span = today ? now - start : 5 * HOUR;
    const date = new Date(start);
    run(rules.open, 'min-khant', {}, start);
    fillShelves(start + span / 20);
    if (ago % 8 === 5) buyMore(start + HOUR / 2);
    if (!today) spend(date.getDate(), start + HOUR);
    const weekend = [0, 6].includes(date.getDay());
    const customers = (weekend ? 11 : 6) + upTo(5);
    const length = today ? span * 0.96 : 10 * HOUR;
    for (let i = 0; i < customers; i += 1) {
      const at = start + span * 0.06 + (length * (i + next() * 0.8)) / (customers + 1);
      const id = sell(at);
      if (id && next() < 0.05) exchangeOne(id, Math.min(now, at + 60000));
    }
    if (!today) closeDay(start + 11 * HOUR);
  }
  addSetAside();
  return records;

  function addSetAside() {
    const piece = onFloor().find((v) => stockOf(shop, v.id).shop > 1 && shop.products[v.product].price > 20000);
    if (!piece || !openDay(shop)) return;
    const input = {
      customer: 'c4',
      lines: [{ variant: piece.id, qty: 1 }],
      payments: [{ way: taken.includes('kbz') ? 'kbz' : taken[0], amount: 10000 }],
      collectBy: now + 9 * 24 * HOUR,
      now,
    };
    run(rules.aside, 'min-khant', input, Math.max(startOfDay(now), now - 60000));
  }
}

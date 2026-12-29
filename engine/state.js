import { checkBalance } from './ledger.js';
import { sum } from './money.js';

// The shop is a list of records. This file reads the list and works out what is true now.

export const PLACES = { shop: 'Shop floor', store: 'Storeroom', aside: 'Set aside', bad: 'Damaged' };
export const ROLES = ['cashier', 'manager', 'owner'];

export function emptyShop() {
  return {
    seen: new Set(),
    settings: {},
    staff: {},
    products: {},
    variants: {},
    customers: {},
    suppliers: {},
    stock: {},
    lastCost: {},
    lastPrice: {},
    lastCount: {},
    balances: {},
    sales: new Map(),
    orders: {},
    asides: {},
    held: {},
    bills: {},
    spent: {},
    refs: new Set(),
    days: [],
    journal: [],
    backupAt: 0,
    backupSize: null,
  };
}

export const openDay = (shop) => shop.days.find((day) => !day.closedAt);
export const forSale = (shop, variant) =>
  Boolean(shop.variants[variant]?.active && shop.products[shop.variants[variant].product].active);
// Every size we sell, and every hidden size that still has pieces. Hiding a size does not make its stock go away.
export const stockList = (shop) =>
  Object.values(shop.variants).filter((v) => v.active || stockOf(shop, v.id).all || stockOf(shop, v.id).bad);
export const variantId = (product, colour, size) => [product, colour, size].join('/');

// The receipt keeps the name of that day, so a new name in Setup does not change old paper.
function nameNow(shop, variant) {
  const { product, colourName, size } = shop.variants[variant];
  return { name: shop.products[product].name, colourName, size };
}

const byType = {
  settings: (shop, { data }) => Object.assign(shop.settings, data),
  staff: (shop, { data }) => (shop.staff[data.id] = data),
  customer: (shop, { data: { approvedBy: _, ...person } }) => (shop.customers[person.id] = person),
  supplier: (shop, { data }) => (shop.suppliers[data.id] = data),
  backup: (shop, { at, data }) => Object.assign(shop, { backupAt: at, backupSize: data.records ?? null }),
  hold: (shop, { id, data, at }) => (shop.held[id] = { id, at, ...data }),
  unhold: (shop, { data }) => delete shop.held[data.id],

  product(shop, { data }) {
    const { variants, ...product } = data;
    shop.products[product.id] = product;
    for (const variant of variants) shop.variants[variant.id] = { ...variant, product: product.id };
  },

  open: (shop, { id, at, by, data }) => shop.days.push({ id, openedAt: at, openedBy: by, ...data }),
  close(shop, { at, by, data }) {
    Object.assign(openDay(shop), data, { closedAt: at, closedBy: by });
  },

  sale(shop, { id, at, by, data }) {
    const day = openDay(shop)?.id;
    const sale = { id, at, by, day, ...data, lines: data.lines.map((l) => ({ ...l, ...nameNow(shop, l.variant), gone: 0 })) };
    if (data.customer) spend(shop, data.customer, data.total);
    if (data.back) {
      const old = shop.sales.get(data.back.sale);
      const nameThen = ({ name, colourName, size }) => ({ name, colourName, size });
      sale.back = { ...data.back, lines: data.back.lines.map((l) => ({ ...l, ...nameThen(old.lines[l.index]) })) };
      for (const { index, qty } of data.back.lines) old.lines[index].gone += qty;
      // A return is taken off the person who bought it, whoever brings it back.
      if (old.customer) spend(shop, old.customer, -sum(data.back.lines, (l) => l.total));
    }
    shop.sales.set(id, sale);
    data.payments.forEach((p) => p.ref && shop.refs.add(p.ref));
    finishBill(shop, data.bill);
    if (data.aside) shop.asides[data.aside].status = 'collected';
  },

  // Money that came before the bill was finished. The bill comes with it, so it can be opened again in any window.
  part(shop, { id, at, by, data }) {
    const { cart, way, amount, ref, approvedBy, sellAnyway } = data;
    const parts = shop.bills[data.bill]?.parts ?? [];
    shop.bills[data.bill] = { at, by, cart, approvedBy, sellAnyway, parts: [...parts, { part: id, way, amount, ref }] };
    if (ref) shop.refs.add(ref);
  },
  partBack(shop, { data }) {
    const { parts } = shop.bills[data.bill];
    shop.bills[data.bill].parts = parts.filter((p) => p.part !== data.part);
  },

  aside(shop, { id, at, data }) {
    shop.asides[id] = { id, at, status: 'waiting', ...data };
    finishBill(shop, data.bill);
  },
  asidePay: (shop, { data }) => (shop.asides[data.aside].paid += data.amount),
  asideCancel: (shop, { data }) => (shop.asides[data.aside].status = 'cancelled'),

  order(shop, { id, at, data }) {
    const lines = data.lines.map((line) => ({ ...line, got: 0, sent: 0 }));
    shop.orders[id] = { id, at, ...data, lines, open: true, owed: 0, total: 0 };
  },
  receive(shop, { at, data }) {
    const order = shop.orders[data.order];
    for (const { index, qty, value } of data.lines) {
      const line = order.lines[index];
      line.got += qty;
      shop.lastCost[line.variant] = Math.round(value / qty);
      shop.lastPrice[line.variant] = line.cost;
    }
    if (data.lines.length) order.receivedAt = at;
    order.owed += data.goods;
    order.total += data.goods;
    order.open = !data.last && order.lines.some((line) => line.got < line.qty);
  },
  sendBack(shop, { data }) {
    const order = shop.orders[data.order];
    order.owed -= data.credit - data.refund;
    order.lines[data.index].sent += data.qty;
  },
  paySupplier: (shop, { data }) => (shop.orders[data.order].owed -= data.amount),
  start: (shop, { data }) => data.stock.forEach((l) => (shop.lastCost[l.variant] = l.cost)),
  count(shop, { id, data }) {
    for (const { variant, cost } of data.lines) {
      shop.lastCount[`${data.place} ${variant}`] = id;
      if (cost !== undefined) shop.lastCost[variant] = cost;
    }
  },
  payTax: () => {},
  move: () => {},
  damage: () => {},
  expense: () => {},
  transfer: () => {},
  checkPocket: () => {},
};

// A bill is finished once, with or without wallet money in it. So a second window can never sell it again.
const finishBill = (shop, bill) => bill && (shop.bills[bill] = { isPaid: true, parts: [] });

const spend = (shop, customer, amount) => (shop.spent[customer] = (shop.spent[customer] ?? 0) + amount);

function checkMoves(shop, moves) {
  const left = {};
  for (const { variant, place, qty } of moves) {
    if (!shop.variants[variant]) throw new Error(`Unknown item: ${variant}`);
    if (!(place in PLACES)) throw new Error(`Unknown place: ${place}`);
    left[`${variant} ${place}`] = (left[`${variant} ${place}`] ?? stockOf(shop, variant)[place]) + qty;
    if (!(left[`${variant} ${place}`] >= 0)) throw new Error(`Stock below zero: ${variant}`);
  }
}

// Adds one record to the shop. The same record twice changes nothing.
export function apply(shop, record) {
  if (shop.seen.has(record.id)) return shop;
  // First everything that can go wrong, then the changes. A record that fails must not leave half of itself behind.
  checkBalance(record);
  if (!byType[record.type]) throw new Error(`Unknown record: ${record.type}`);
  checkMoves(shop, record.moves ?? []);
  byType[record.type](shop, record);
  shop.seen.add(record.id);

  for (const { variant, place, qty, value, why } of record.moves ?? []) {
    const stock = (shop.stock[variant] ??= { shop: 0, store: 0, aside: 0, bad: 0, value: 0, moves: [] });
    stock[place] += qty;
    stock.value += value;
    stock.moves.push({ at: record.at, by: record.by, type: record.type, ref: record.id, place, qty, why });
  }
  for (const { account, amount } of record.entries ?? []) {
    shop.balances[account] = (shop.balances[account] ?? 0) + amount;
  }
  if (record.entries?.length) {
    const { id, at, by, type, data } = record;
    shop.journal.push({ id, at, by, type, note: data.note ?? '', entries: record.entries });
  }
  return shop;
}

export const rebuild = (records) => records.reduce(apply, emptyShop());

export function stockOf(shop, variant) {
  const { shop: floor = 0, store = 0, aside = 0, bad = 0, value = 0 } = shop.stock[variant] ?? {};
  return { shop: floor, store, aside, bad, value, free: floor + store, all: floor + store + aside };
}

export const priceOf = (product) => product.salePrice || product.price;
export const balance = (shop, account) => shop.balances[account] ?? 0;

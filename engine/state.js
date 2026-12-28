import { checkBalance } from './ledger.js';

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
    lastCount: {},
    balances: {},
    sales: new Map(),
    orders: {},
    asides: {},
    held: {},
    days: [],
    journal: [],
    backupAt: 0,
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
  customer: (shop, { data }) => (shop.customers[data.id] = data),
  supplier: (shop, { data }) => (shop.suppliers[data.id] = data),
  backup: (shop, { at }) => (shop.backupAt = at),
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
    if (data.back) {
      const old = shop.sales.get(data.back.sale);
      const nameThen = ({ name, colourName, size }) => ({ name, colourName, size });
      sale.back = { ...data.back, lines: data.back.lines.map((l) => ({ ...l, ...nameThen(old.lines[l.index]) })) };
      for (const { index, qty } of data.back.lines) old.lines[index].gone += qty;
    }
    shop.sales.set(id, sale);
    if (data.aside) shop.asides[data.aside].status = 'collected';
  },

  aside: (shop, { id, at, data }) => (shop.asides[id] = { id, at, status: 'waiting', ...data }),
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
  move: () => {},
  damage: () => {},
  expense: () => {},
  transfer: () => {},
  checkPocket: () => {},
};

// Adds one record to the shop. The same record twice changes nothing.
export function apply(shop, record) {
  if (shop.seen.has(record.id)) return shop;
  checkBalance(record);
  shop.seen.add(record.id);
  if (!byType[record.type]) throw new Error(`Unknown record: ${record.type}`);
  byType[record.type](shop, record);

  for (const { variant, place, qty, value } of record.moves ?? []) {
    if (!shop.variants[variant]) throw new Error(`Unknown item: ${variant}`);
    const stock = (shop.stock[variant] ??= { shop: 0, store: 0, aside: 0, bad: 0, value: 0, moves: [] });
    stock[place] += qty;
    if (stock[place] < 0) throw new Error(`Stock below zero: ${variant}`);
    stock.value += value;
    stock.moves.push({ at: record.at, by: record.by, type: record.type, ref: record.id, place, qty });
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

import { isBarcode } from './barcode.js';
import { POCKETS } from './ledger.js';
import { isMoney, sum } from './money.js';
import { apply, emptyShop, openDay, ROLES, stockOf } from './state.js';

// A record is saved forever, so it is read once here before it is written. A backup is read the same way.
// The rules ask "is this allowed?". This file asks "does this record tell one story?":
// the receipt, the money entries and the stock must all say the same thing.

const must = (ok, what) => {
  if (!ok) throw new Error(`This record does not add up: ${what}`);
};
const isPieces = (n) => Number.isSafeInteger(n) && n > 0;
const isWords = (text) => typeof text === 'string' && text.trim() !== '';

const checks = {
  settings(shop, { tax, cashStep, ways, levels, name, letters }) {
    must(name === undefined || isWords(name), 'shop name');
    must(letters === undefined || isBarcode(letters), 'receipt letters');
    must(tax === undefined || (tax >= 0 && tax <= 50), 'tax');
    must(cashStep === undefined || isPieces(cashStep), 'rounding');
    must(ways === undefined || (ways.length > 0 && ways.every((way) => POCKETS.includes(way))), 'payment types');
    must(levels === undefined || levels.every((l) => isMoney(l.from) && isMoney(l.percent) && l.percent <= 100), 'member levels');
  },
  staff: (shop, { id, name, role }) => must(id && isWords(name) && ROLES.includes(role), 'person'),
  customer: (shop, { id, name, phone }) => must(id && isWords(name) && isWords(phone), 'customer'),
  supplier: (shop, { id, name }) => must(id && isWords(name), 'supplier'),
  product(shop, { id, name, price, salePrice, variants }) {
    must(id && isWords(name) && isMoney(price) && isMoney(salePrice ?? 0), 'item');
    must(variants.length > 0 && variants.every((v) => v.id && isBarcode(v.code)), 'sizes and barcodes');
  },
  open: (shop) => must(!openDay(shop), 'the day is open twice'),
  close: (shop, { difference, toBank }, moved) => must(openDay(shop) && moved('cash') === difference - toBank, 'closing'),

  sale(shop, { customer, lines, total, tax, due, rounding, payments, back, aside }, moved) {
    must(!customer || shop.customers[customer], 'customer');
    must(isMoney(total) && isMoney(tax) && isMoney(sum(lines, (l) => l.total)), 'total');
    for (const { variant, qty, price } of lines) must(shop.variants[variant] && isPieces(qty) && isMoney(price), 'line');
    must(sum(lines, (l) => l.total) === total && sum(lines, (l) => l.tax) === tax, 'lines and total');
    const waiting = aside ? shop.asides[aside] : null;
    must(!aside || waiting?.status === 'waiting', 'set aside');

    const old = back ? shop.sales.get(back.sale) : null;
    for (const { index, qty } of back?.lines ?? []) {
      const line = old?.lines[index];
      must(line && isPieces(qty) && qty <= line.qty - line.gone, 'return');
    }
    must(due === total - (back?.credit ?? 0) - (waiting?.paid ?? 0), 'amount to pay');
    must(sum(payments, (p) => p.amount) + rounding === due, 'payments');
    for (const pocket of POCKETS) {
      must(sum(payments.filter((p) => p.way === pocket), (p) => p.amount) === moved(pocket), `money in ${pocket}`);
    }
    must(moved('sales') === tax - total && moved('deposits') === (waiting?.paid ?? 0), 'sales');
    must(moved('cost') === sum(lines, (l) => l.cost) - sum(back?.lines ?? [], (l) => l.cost), 'cost');
  },

  aside(shop, { customer, lines, total, paid }, moved) {
    must(shop.customers[customer] && lines.length && lines.every((l) => shop.variants[l.variant] && isPieces(l.qty)), 'set aside');
    must(isMoney(paid) && paid <= total && moved('deposits') === -paid, 'first payment');
  },
  asidePay(shop, { aside, amount }, moved) {
    must(shop.asides[aside]?.status === 'waiting' && isPieces(amount) && moved('deposits') === -amount, 'payment');
  },
  asideCancel(shop, { aside, fee, refund }, moved) {
    const { status, paid } = shop.asides[aside] ?? {};
    must(status === 'waiting' && fee + refund === paid && moved('deposits') === paid, 'set aside');
  },

  order(shop, { supplier, lines }) {
    must(shop.suppliers[supplier] && lines.length > 0, 'order');
    must(lines.every((l) => shop.variants[l.variant] && isPieces(l.qty) && isMoney(l.cost)), 'order lines');
  },
  receive(shop, { order, lines, goods }, moved) {
    const from = shop.orders[order];
    must(from?.open && isMoney(goods) && moved('suppliers') === -goods, 'delivery');
    must(lines.every(({ index, qty }) => isPieces(qty) && qty <= from.lines[index]?.qty - from.lines[index]?.got), 'pieces');
  },
  sendBack(shop, { order, index, qty, credit, refund }, moved) {
    const line = shop.orders[order]?.lines[index];
    must(line && isPieces(qty) && qty <= line.got - line.sent, 'pieces sent back');
    must(isMoney(refund) && moved('suppliers') === credit - refund, 'credit');
  },
  paySupplier: (shop, { order, amount }, moved) =>
    must(shop.orders[order]?.owed >= amount && isPieces(amount) && moved('suppliers') === amount, 'payment'),
};

// The shop here is the one from before this record.
export function checkRecord(shop, record) {
  const { id, at, type, data, entries = [] } = record;
  must(isWords(id) && Number.isSafeInteger(at) && data && typeof data === 'object', 'time and number');
  const moved = (account) => sum(entries.filter((e) => e.account === account), (e) => e.amount);
  checks[type]?.(shop, data, moved);
}

// Only the parts this record can change are copied. A shop with years of sales is too big to copy for every tap.
function smallCopy(shop, { data, moves = [] }) {
  const only = (from, id) => (id && from[id] ? { [id]: structuredClone(from[id]) } : {});
  const old = shop.sales.get(data.back?.sale);
  const stock = moves.map(({ variant }) => [variant, { ...stockOf(shop, variant), moves: [] }]);
  return {
    ...emptyShop(),
    products: { ...shop.products },
    variants: { ...shop.variants },
    stock: Object.fromEntries(stock),
    days: structuredClone(shop.days),
    asides: only(shop.asides, data.aside),
    orders: only(shop.orders, data.order),
    sales: new Map(old && [[data.back.sale, structuredClone(old)]]),
  };
}

// Tries the record before it is saved. It goes through text first, because a backup file is text too.
export function rehearse(shop, record) {
  const asText = JSON.parse(JSON.stringify(record));
  checkRecord(shop, asText);
  apply(smallCopy(shop, asText), asText);
}

// Reads a whole list from a file and stops at the first record that is wrong.
export function strictRebuild(records) {
  return records.reduce((shop, record) => {
    checkRecord(shop, record);
    return apply(shop, record);
  }, emptyShop());
}

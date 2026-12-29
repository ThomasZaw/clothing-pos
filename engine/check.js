import { POCKETS } from './ledger.js';
import { priceLines } from './money.js';
import * as rules from './rules.js';
import { apply, emptyShop, openDay, stockOf } from './state.js';

// A record is saved forever, so it is read once here before it is written. A backup is read the same way.
// I trust nothing in it. I read what the person typed, ask the rule again, and what the rule makes must be the same:
// the receipt, the pieces, their cost, their reason and the money. Only "may this person do it?" is not asked again.

const must = (ok, what) => {
  if (!ok) throw new Error(`This record does not add up: ${what}`);
};
const plain = (value) => JSON.parse(JSON.stringify(value));
const moneyIn = (entries, sign = 1) =>
  entries.filter((e) => POCKETS.includes(e.account) && e.amount * sign > 0).map((e) => ({ way: e.account, amount: e.amount * sign }));
const amountOf = (entries, account) => entries.find((e) => e.account === account)?.amount ?? 0;

// The screens show these as words. Anything else there could stop a page.
const WORDS = ['id', 'name', 'phone', 'group', 'colour', 'colourName', 'size', 'code', 'photo', 'note', 'ref', 'reason', 'no', 'address', 'thanks'];
function readable(value, where) {
  if (typeof value !== 'object' || value === null) return;
  for (const [key, inside] of Object.entries(value)) {
    must(!Array.isArray(value) || inside !== null, `${where}, an empty line`);
    must(!WORDS.includes(key) || inside === null || typeof inside === 'string', `${where}, ${key}`);
    readable(inside, `${where}, ${key}`);
  }
}

// For every kind of record: the rule, and how to read the form back out of it.
// Older records did not keep every answer. Then the moves or the money entries still tell it.
const again = {
  settings: (r) => [rules.settings, r.data],
  staff: (r) => [rules.staff, r.data],
  product: (r) => [rules.product, r.data],
  customer: (r) => [rules.customer, r.data],
  supplier: (r) => [rules.supplier, r.data],
  backup: (r) => [rules.backup, r.data],
  hold: (r) => [rules.hold, r.data],
  unhold: (r) => [rules.unhold, r.data],
  start: (r) => [rules.start, { ...r.data, money: Object.fromEntries(moneyIn(r.entries).map((p) => [p.way, p.amount])) }],
  open: () => [rules.open],
  close: (r, shop) => [rules.close, { ...r.data, day: openDay(shop)?.id }],

  sale(r) {
    const { lines, total, payments, back, aside, bill, ...data } = r.data;
    const own = payments.filter((p) => !p.part).map(({ amount, ...p }) => (p.way === 'cash' || amount < 0 ? p : { ...p, amount }));
    if (aside) return [rules.asideCollect, { ...data, aside, payments: own }];
    // The discount on the whole bill is what is missing between the lines and the total. A member level finds its own.
    const missing = priceLines(lines).net - total;
    const off = missing && !data.level ? { kind: 'amount', value: missing } : null;
    return [rules.sale, { ...data, bill, lines, off, back, payments: own }];
  },
  part: (r) => [rules.part, r.data],
  partBack: (r) => [rules.partBack, r.data],

  aside: (r) => [rules.aside, { ...r.data, payments: moneyIn(r.entries) }],
  asidePay: (r) => [rules.asidePay, { ...r.data, payments: moneyIn(r.entries) }],
  asideCancel: (r) => [rules.asideCancel, r.data],

  move: (r) => [rules.move, r.data],
  count: (r) => [rules.count, r.data],
  damage({ data, moves: [first] }) {
    return [rules.damage, { variant: first?.variant, place: first?.place, qty: -first?.qty, ...data }];
  },

  order: (r) => [rules.order, r.data],
  receive: (r) => [rules.receive, { ...r.data, freightFrom: moneyIn(r.entries, -1)[0]?.way }],
  sendBack: (r) => [rules.sendBack, { place: r.moves[0]?.place, ...r.data }],
  paySupplier: (r) => [rules.paySupplier, r.data],
  payTax: (r) => [rules.payTax, r.data],

  expense: (r) => [rules.expense, { amount: amountOf(r.entries, r.data.kind), ...r.data }],
  transfer: (r) => [rules.transfer, { fee: amountOf(r.entries, 'bankfees'), ...r.data }],
  checkPocket: (r) => [rules.checkPocket, r.data],
};

// These answers are kept since the third round. In an older record they are missing, and that is fine.
const NEWER = { aside: ['no'], count: ['brought'], damage: ['variant', 'place', 'qty'], expense: ['amount'], sendBack: ['place'], transfer: ['fee'], sale: ['terms'] };

// Everything the rule makes must be in the record with the same value, and the record may not say anything more.
function same(made, saved, where, newer = []) {
  if (typeof made !== 'object' || made === null || typeof saved !== 'object' || saved === null) return must(made === saved, where);
  must(Array.isArray(made) === Array.isArray(saved), where);
  for (const key of new Set([...Object.keys(made), ...Object.keys(saved)])) {
    if (!(key in saved) && newer.includes(key)) continue;
    must(key in made && key in saved, `${where}, ${key}`);
    same(made[key], saved[key], `${where}, ${key}`);
  }
}

// How many pieces and how much money went where. The order inside one record does not matter.
const totals = (list, name, ...keys) => {
  const all = {};
  for (const item of list) {
    const row = (all[name(item)] ??= keys.map(() => 0));
    keys.forEach((key, i) => (row[i] += item[key]));
  }
  return Object.fromEntries(Object.entries(all).filter(([, row]) => row.some(Boolean)));
};
const goods = (moves) => totals(moves, (m) => `${m.variant} ${m.place}`, 'qty', 'value');
const reasons = (moves) => totals(moves.filter((m) => m.why), (m) => `${m.variant} ${m.place} ${m.why}`, 'qty');
const books = (entries) => totals(entries, (e) => e.account, 'amount');

// The shop here is the one from before this record.
export function checkRecord(shop, record) {
  const { id, at, by, type, data } = record;
  must(typeof id === 'string' && id && rules.isDay(at) && data && typeof data === 'object', 'time and number');
  must(again[type], `nobody knows the type ${type}`);
  readable(data, 'data');
  const full = { ...record, moves: record.moves ?? [], entries: record.entries ?? [] };
  const [rule, input] = again[type](full, shop);
  const made = plain(rule({ ...shop, again: true }, by, input));
  must(made.type === type, 'type');
  same(made.data, data, 'data', NEWER[type]);
  same(goods(made.moves ?? []), goods(full.moves), 'pieces');
  // Before the third round a move had no reason. Such a record is not wrong, so I only compare when there is one.
  if (full.moves.some((m) => m.why)) same(reasons(made.moves), reasons(full.moves), 'reason');
  same(books(made.entries ?? []), books(full.entries), 'money');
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
    bills: only(shop.bills, data.bill),
    asides: only(shop.asides, data.aside),
    orders: only(shop.orders, data.order),
    sales: new Map(old && [[data.back.sale, structuredClone(old)]]),
  };
}

// Tries the record before it is saved. It goes through text first, because a backup file is text too.
export function rehearse(shop, record) {
  const asText = plain(record);
  checkRecord(shop, asText);
  apply(smallCopy(shop, asText), asText);
}

// Reads a whole list from a file and stops at the first record that is wrong.
export function strictRebuild(records) {
  const shop = records.reduce((now, record) => {
    checkRecord(now, record);
    return apply(now, record);
  }, emptyShop());
  must(shop.seen.size === records.length, 'a record is there twice');
  must(records.some((r) => r.type === 'start'), 'the first stock and money are missing');
  // One missing setting, and the next sale could not work out its tax.
  for (const key of rules.NEEDED) must(key in shop.settings, `no ${key}`);
  must(Object.values(shop.staff).some((s) => s.active && s.role === 'owner'), 'no owner');
  return shop;
}

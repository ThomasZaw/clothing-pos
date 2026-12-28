import './fakedb.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { savedIn } from './fakedb.js';
import { fromBackup, openShop, toBackup } from '../engine/log.js';
import { startOfDay } from '../engine/reports.js';
import * as rules from '../engine/rules.js';
import { balance, openDay, rebuild, stockList, stockOf, variantId } from '../engine/state.js';
import { SHOPS } from '../shops/index.js';
import { sampleRecords } from '../shops/sample.js';
import { cash, line, SCARF, SHIRT, smallShop } from './helpers.js';

// The second review. A sister till had these faults, so each one is tried here too.

const refuses = (work, words) => assert.throws(work, (error) => error instanceof rules.NotAllowed && words.test(error.message));
const info = SHOPS['hnin-lane'];
const item = (shop, changes) => ({ ...shop.products.shirt, variants: [shop.variants[SHIRT]], ...changes });
const window = (name, onReset = () => {}) => openShop(name, onReset);

// ---------- The list of records ----------

test('a record that cannot be read again is never saved', async () => {
  const log = await window('unreadable');
  await log.begin(sampleRecords(info));
  const before = savedIn('unreadable').length;
  const ghost = () => ({ type: 'count', data: { place: 'shop', lines: [] }, moves: [{ variant: 'ghost', place: 'shop', qty: 1, value: 0 }] });
  await assert.rejects(log.run(ghost, 'thida', {}), rules.NotAllowed);
  const below = () => ({ type: 'move', data: {}, moves: [{ variant: 'shirt/sand/M', place: 'shop', qty: -9999, value: 0 }] });
  await assert.rejects(log.run(below, 'thida', {}), rules.NotAllowed);
  assert.equal(savedIn('unreadable').length, before);
  assert.ok(rebuild(savedIn('unreadable')));
  assert.equal(stockOf(log.shop, 'shirt/sand/M').shop >= 0, true);
  // The shop still works after the refusal.
  assert.ok(await log.run(rules.hold, 'thida', { cart: { lines: [] } }));
});

test('counting an item nobody knows is refused', () => {
  const { shop } = smallShop();
  refuses(() => rules.count(shop, 'boss', { place: 'shop', lines: [{ variant: 'ghost', expected: 0, counted: 1, cost: 5 }] }), /no longer in the shop/);
});

test('two windows opening an empty shop make it once', async () => {
  const [a, b] = await Promise.all([window('twice'), window('twice')]);
  assert.ok(a.isEmpty() && b.isEmpty());
  await a.begin(sampleRecords(info));
  await a.run(rules.customer, 'thida', { id: 'new', name: 'First', phone: '09770009999' });
  await b.begin(sampleRecords(info));
  assert.ok(b.shop.customers.new, 'the second window kept what the first one saved');
});

test('two windows saving the same tap save it once', async () => {
  const [a, b] = await Promise.all([window('tap'), window('tap')]);
  await a.begin(sampleRecords(info));
  const one = { id: 'c99', name: 'One', phone: '09770008888' };
  const before = savedIn('tap').length;
  await Promise.allSettled([a.run(rules.customer, 'thida', one, 'x'), a.run(rules.customer, 'thida', one, 'x'), b.run(rules.customer, 'thida', one, 'x')]);
  assert.equal(savedIn('tap').length, before + 1);
});

test('a window that still shows the old shop cannot write into a restored one', async () => {
  let told = false;
  const [a, b] = [await window('restored'), await window('restored', () => (told = true))];
  await a.begin(sampleRecords(info));
  await b.run(rules.hold, 'thida', { cart: { lines: [] } });
  const other = sampleRecords(SHOPS['depot-48']);
  const [, late] = await Promise.allSettled([a.replaceWith(other), b.run(rules.hold, 'thida', { cart: { lines: [] } })]);
  assert.equal(late.status, 'rejected');
  assert.equal(savedIn('restored').length, other.length);
  assert.ok(told);
});

// ---------- Backups ----------

test('a backup with an owner who has no PIN, or a changed receipt, is refused', () => {
  const records = sampleRecords(info);
  const change = (work) => {
    const copy = structuredClone(records);
    work((type) => copy.find((r) => r.type === type), copy);
    return () => fromBackup(toBackup(copy));
  };
  assert.ok(change(() => {})());
  assert.throws(change((first) => (first('staff').data.pin = '')), /damaged/, 'no PIN');
  assert.throws(change((first) => (first('sale').data.total = 999999999)), /damaged/, 'total');
  assert.throws(change((first) => (first('sale').data.due += 1000)), /damaged/, 'due');
  assert.throws(change((first) => (first('sale').data.payments[0].amount += 1000)), /damaged/, 'payment');
  assert.throws(change((first) => (first('sale').data.lines[0].qty = 1.5)), /damaged/, 'pieces');
  assert.throws(change((first) => (first('sale').data.lines[0].variant = 'ghost')), /damaged/, 'item');
  assert.throws(change((first) => (first('receive').data.goods += 1000)), /damaged/, 'delivery');
  assert.throws(change((first) => (first('paySupplier').data.amount += 1000)), /damaged/, 'supplier payment');
  assert.throws(change((first) => (first('aside').data.paid += 1000)), /damaged/, 'deposit');
  assert.throws(change((first) => (first('product').data.variants = [])), /damaged/, 'item without sizes');
  assert.throws(change((first) => (first('product').data.variants[0].code = 'ဆေး')), /damaged/, 'barcode');
  assert.throws(change((first) => delete first('sale').at), /damaged/, 'time');
  assert.throws(change((first, list) => (list.find((r) => r.data.back).data.back.lines[0].qty = 5)), /damaged/, 'return');
});

test('every sample shop can be saved and opened again', () => {
  for (const shop of Object.values(SHOPS)) assert.ok(fromBackup(toBackup(sampleRecords(shop))));
});

// ---------- Buying ----------

function delivered({ shop, run }, qty = 10, cost = 6000) {
  const order = run(rules.order, { supplier: 's1', lines: [{ variant: SCARF, qty, cost }] });
  run(rules.receive, { order, lines: [{ index: 0, qty }], place: 'store' });
  return shop.orders[order];
}

test('the supplier cannot give back more than the pieces cost', () => {
  const { shop, run } = smallShop();
  const { id: order } = delivered({ shop, run });
  const back = { order, index: 0, place: 'store', qty: 2 };
  refuses(() => rules.sendBack(shop, 'boss', { ...back, credit: 2000000 }), /12,000/);
  assert.ok(rules.sendBack(shop, 'boss', { ...back, credit: 12000 }));
});

test('pieces a customer set aside cannot go back to the supplier', () => {
  const { shop, run } = smallShop();
  const { id: order } = delivered({ shop, run });
  run(rules.aside, { customer: 'c1', lines: [line(SCARF)], payments: [{ way: 'cash', amount: 1000 }] });
  refuses(() => rules.sendBack(shop, 'boss', { order, index: 0, place: 'aside', qty: 1, credit: 0 }), /Choose where/);
});

test('one delivery typed in two windows counts once', () => {
  const { shop, run } = smallShop();
  const order = run(rules.order, { supplier: 's1', lines: [{ variant: SCARF, qty: 100, cost: 5000 }] });
  const delivery = { order, lines: [{ index: 0, qty: 20 }], place: 'store', shown: 0 };
  run(rules.receive, delivery);
  refuses(() => rules.receive(shop, 'boss', delivery), /another window/);
  run(rules.receive, { ...delivery, shown: 20 });
  assert.equal(shop.orders[order].owed, 200000);
});

test('one supplier payment typed in two windows is paid once', () => {
  const { shop, run } = smallShop();
  const { id: order } = delivered({ shop, run });
  const payment = { order, amount: 20000, from: 'bank', shown: 60000 };
  run(rules.paySupplier, payment);
  refuses(() => rules.paySupplier(shop, 'boss', payment), /another window/);
});

test('an empty cost is not free, but a zero that somebody typed is', () => {
  const { shop } = smallShop();
  const buy = (cost) => rules.order(shop, 'boss', { supplier: 's1', lines: [{ variant: SCARF, qty: 1, cost }] });
  refuses(() => buy(null), /0 if it was free/);
  assert.ok(buy(0));
});

// ---------- Selling ----------

test('the customer pays the amount that was on the screen, or nothing is saved', () => {
  const { shop, run } = smallShop();
  const cart = { lines: [line(SCARF)], payments: cash(20000), shown: 15000 };
  run(rules.product, { ...shop.products.scarf, variants: [shop.variants[SCARF]], price: 18000 });
  refuses(() => rules.sale(shop, 'cashier', cart), /18,000/);
  run(rules.sale, { ...cart, shown: 18000 }, 'cashier');
  const aside = { customer: 'c1', lines: [line(SCARF)], payments: [{ way: 'cash', amount: 1000 }], shown: 15000 };
  refuses(() => rules.aside(shop, 'cashier', aside), /18,000/);
});

test('a set-aside is only collected at its own price', () => {
  const { shop, run } = smallShop();
  const id = run(rules.aside, { customer: 'c1', lines: [line(SHIRT)], payments: [{ way: 'cash', amount: 10000 }] });
  const trick = { aside: id, customer: 'c1', lines: [{ variant: SHIRT, qty: 1, price: 1 }], payments: [{ way: 'cash' }] };
  refuses(() => rules.sale(shop, 'cashier', trick), /set aside/);
  assert.equal(rules.priceCart(shop, trick).total, 38000);
});

test('a set-aside payment made in another window is seen first', () => {
  const { shop, run } = smallShop();
  const aside = run(rules.aside, { customer: 'c1', lines: [line(SHIRT)], payments: [{ way: 'cash', amount: 10000 }] });
  run(rules.asidePay, { aside, payments: [{ way: 'cash', amount: 5000 }], shown: 28000 });
  refuses(() => rules.asidePay(shop, 'boss', { aside, payments: [{ way: 'cash', amount: 5000 }], shown: 28000 }), /another window/);
  refuses(() => rules.asideCollect(shop, 'boss', { aside, payments: cash(28000), shown: 28000 }), /another window/);
  run(rules.asideCollect, { aside, payments: cash(23000), shown: 23000 });
});

test('half a shirt cannot be set aside, and hidden clothes cannot either', () => {
  const { shop, run } = smallShop();
  const keep = (qty) => rules.aside(shop, 'boss', { customer: 'c1', lines: [line(SHIRT, qty)], payments: [{ way: 'cash', amount: 1000 }] });
  refuses(() => keep(0.5), /number of pieces/);
  run(rules.product, item(shop, { active: false }));
  refuses(() => keep(1), /not for sale/);
});

test('bringing everything back leaves no spending behind', () => {
  const { shop, run } = smallShop();
  run(rules.product, item(shop, { price: 150 }));
  const sale = run(rules.sale, { customer: 'c1', lines: [line(SHIRT)], off: { kind: 'percent', value: 10 }, payments: cash(100) });
  assert.equal(rules.spentBy(shop, 'c1'), 135);
  run(rules.sale, { lines: [], back: { sale, lines: [{ index: 0, qty: 1 }] } });
  assert.equal(rules.spentBy(shop, 'c1'), 0);
});

test('an old receipt keeps the name it was sold under', () => {
  const { shop, run } = smallShop();
  const sale = run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  run(rules.product, item(shop, { name: 'Summer shirt' }));
  assert.equal(shop.sales.get(sale).lines[0].name, 'shirt');
  const back = run(rules.sale, { lines: [], back: { sale, lines: [{ index: 0, qty: 1 }] } });
  assert.equal(shop.sales.get(back).back.lines[0].name, 'shirt');
});

// ---------- Stock ----------

test('a hidden size stays in the stock list until it is gone', () => {
  const { shop, run } = smallShop();
  const small = { ...shop.variants[SHIRT], id: variantId('shirt', 'sand', 'S'), size: 'S', code: '2009' };
  run(rules.product, item(shop, { variants: [{ ...shop.variants[SHIRT], active: false }, { ...small, active: false }] }));
  assert.deepEqual(stockList(shop).map((v) => v.id).sort(), [SCARF, SHIRT].sort());
  const value = stockList(shop).reduce((n, v) => n + stockOf(shop, v.id).value, 0);
  assert.equal(value, balance(shop, 'stock'));
});

test('a barcode that cannot be printed is refused', () => {
  const { shop } = smallShop();
  refuses(() => rules.product(shop, 'boss', item(shop, { variants: [{ ...shop.variants[SHIRT], code: 'ဆေး၁' }] })), /plain letters/);
});

// ---------- Money and people ----------

test('the drawer does not move while the day is closed', () => {
  const { shop, run } = smallShop();
  const { id: order } = delivered({ shop, run });
  const { id: open } = shop.orders[run(rules.order, { supplier: 's1', lines: [{ variant: SCARF, qty: 1, cost: 1 }] })];
  run(rules.close, { day: openDay(shop).id, counted: 100000 });
  refuses(() => rules.expense(shop, 'boss', { kind: 'other', amount: 30000, from: 'cash' }), /Open the day/);
  refuses(() => rules.transfer(shop, 'boss', { from: 'owner', to: 'cash', amount: 100 }), /Open the day/);
  refuses(() => rules.transfer(shop, 'boss', { from: 'cash', to: 'bank', amount: 100 }), /Open the day/);
  refuses(() => rules.paySupplier(shop, 'boss', { order, amount: 100, from: 'cash' }), /Open the day/);
  refuses(() => rules.receive(shop, 'boss', { order: open, lines: [{ index: 0, qty: 1 }], place: 'store', freight: 100 }), /Open the day/);
  assert.ok(rules.receive(shop, 'boss', { order: open, lines: [{ index: 0, qty: 1 }], place: 'store' }));
  assert.ok(rules.expense(shop, 'boss', { kind: 'rent', amount: 30000, from: 'bank' }));
  run(rules.paySupplier, { order, amount: 60000, from: 'bank' });
  refuses(() => rules.sendBack(shop, 'boss', { order, index: 0, place: 'store', qty: 1, credit: 6000 }), /Open the day/);
});

test('only the owner sees profit, the bank and what the shop is worth', () => {
  const { shop } = smallShop();
  assert.deepEqual(['boss', 'manager', 'cashier'].map((who) => rules.can(shop, who, 'profit')), [true, false, false]);
  assert.equal(rules.can(shop, 'manager', 'reports'), true);
});

test('a cashier can add a customer, but a manager must agree to a change', () => {
  const { shop, run } = smallShop();
  run(rules.customer, { id: 'c5', name: 'Nilar', phone: '09770001005' }, 'cashier');
  const change = { id: 'c5', name: 'Nilar', phone: '09770001006' };
  refuses(() => rules.customer(shop, 'cashier', change), /manager needs to approve/);
  run(rules.customer, { ...change, approvedBy: 'manager' }, 'cashier');
  // Yesterday's approval must not open the next change.
  refuses(() => rules.customer(shop, 'cashier', { ...shop.customers.c5, phone: '09770001007' }), /manager needs to approve/);
});

test('a role nobody knows is refused', () => {
  const { shop } = smallShop();
  refuses(() => rules.staff(shop, 'boss', { id: 'x', name: 'X', role: 'king', pin: '9999', active: true }), /role/);
});

test('the sample shop stays inside today, even just after midnight', () => {
  for (const [hour, minute] of [[0, 0], [0, 10], [3, 0], [12, 0]]) {
    const now = new Date(2026, 11, 1, hour, minute).getTime();
    const records = sampleRecords(info, now);
    const shop = rebuild(records);
    assert.ok(openDay(shop).openedAt >= startOfDay(now), `${hour}:${minute} opened yesterday`);
    assert.ok(records.every((r) => r.at <= now), `${hour}:${minute} has a record from the future`);
  }
});

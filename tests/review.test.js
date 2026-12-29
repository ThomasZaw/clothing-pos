import './fakedb.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { savedIn } from './fakedb.js';
import { fromBackup, openShop, readBackup, toBackup } from '../engine/log.js';
import { isMoneyText } from '../engine/money.js';
import { counts, daysBack, periodOf, profit, sellThrough, sinceBackup, startOfDay, tradingDay } from '../engine/reports.js';
import * as rules from '../engine/rules.js';
import { apply, balance, openDay, rebuild, stockList, stockOf, variantId } from '../engine/state.js';
import { SHOPS } from '../shops/index.js';
import { newShop } from '../shops/new.js';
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

// ---------- The third round. Each test uses the numbers from the review. ----------

const damaged = (records, work, why) => {
  const copy = structuredClone(records);
  work((type, test = () => true) => copy.find((r) => r.type === type && test(r)), copy);
  assert.throws(() => fromBackup(toBackup(copy)), /damaged/, why);
};
const one = (id, changes = {}) => ({ id, name: id, group: 'Tops', price: 38000, salePrice: 0, active: true, variants: [{ id: `${id}/red/S`, colour: 'red', colourName: 'Red', size: 'S', code: `9${id.length}`, active: true }], ...changes });

test('1: a backup is worked out again, line by line, and must say the same', () => {
  const records = sampleRecords(info);
  damaged(records, (first) => (first('sale').data.lines[0].qty = 99), 'pieces on the receipt');
  damaged(records, (first) => (first('sale').moves[0].qty = 0), 'pieces taken from the shelf');
  damaged(records, (first) => (first('sale').data.change = 10000000), 'change');
  damaged(records, (first) => (first('sale', (r) => r.data.payments[0].given).data.payments[0].given += 5000), 'cash given');
  damaged(records, (first) => (first('sale').data.lines[0].cost += 1), 'cost');
  damaged(records, (first) => delete first('sale').data.lines[0].tax, 'tax of a line');
  damaged(records, (first) => (first('sale').data.lines[0].price -= 1000), 'price');
  damaged(records, (first) => (first('sale', (r) => r.data.back).data.back.credit += 50), 'credit');
  damaged(records, (first) => (first('receive').moves[0].place = 'shop'), 'room of a delivery');
  damaged(records, (first) => (first('close').data.counted += 1000), 'closing');
  damaged(records, (first) => (first('start').data.stock[0].qty += 1), 'first stock');
  damaged(records, (first) => (first('transfer').data.amount += 1), 'moved money');
  damaged(records, (first) => (first('move').data.lines[0].qty += 1), 'moved pieces');
  // Two entries that still add up to zero, but tell another story.
  damaged(records, (first) => first('expense').entries.forEach((e) => (e.amount *= 2)), 'cost paid twice');
  damaged(records, (first) => {
    // Never the kind it already was, or on some dates nothing would be changed.
    const cost = first('expense').entries.find((e) => e.amount > 0);
    cost.account = cost.account === 'rent' ? 'wages' : 'rent';
  }, 'another kind of cost');
});

test('2: a PIN in a backup is text, four numbers, and nobody shares it', () => {
  const records = sampleRecords(info);
  const pin = (id, value) => (first) => (first('staff', (r) => r.data.id === id).data.pin = value);
  damaged(records, pin('thida', 1111), 'a number is not text');
  damaged(records, pin('su-su', '1111'), 'the same PIN twice');
  damaged(records, pin('su-su', '33'), 'too short');
});

test('3: first stock counted in two rooms is the owner’s, not profit', () => {
  const { shop, run } = smallShop();
  run(rules.product, one('new'));
  const owner = balance(shop, 'owner');
  const count = (place, lastCount) => run(rules.count, { place, lines: [{ variant: 'new/red/S', expected: 0, counted: 2, lastCount, cost: 21000 }] });
  count('shop');
  count('store');
  assert.equal(owner - balance(shop, 'owner'), 84000);
  assert.equal(balance(shop, 'loss'), 0);
  run(rules.sale, { lines: [line('new/red/S')], payments: cash(38000) });
  assert.equal(profit(shop, { from: 0, to: Date.now() }).net, 17000);
  // A room that was counted before is not new. One more piece there was found.
  const store = shop.lastCount['store new/red/S'];
  run(rules.count, { place: 'store', lines: [{ variant: 'new/red/S', expected: 2, counted: 3, lastCount: store }] });
  assert.equal(balance(shop, 'loss'), -21000);
});

const kbz = (amount, ref = '') => ({ way: 'kbz', amount, ref });
const bill = (lines = [line(SHIRT)]) => ({ id: 'x', bill: 'b1', lines, customer: null, off: null, back: null });

test('4: a wallet part payment is in the books at once, and the sale uses it up', () => {
  const { shop, run } = smallShop();
  run(rules.part, { cart: bill(), ...kbz(20000, '123456'), shown: 38000 }, 'cashier');
  assert.deepEqual([balance(shop, 'kbz'), balance(shop, 'deposits')], [20000, -20000]);
  assert.equal(rules.partsOf(shop, 'b1').length, 1);
  assert.ok(shop.refs.has('123456'));
  // Checking the wallet now finds nothing wrong.
  assert.equal(rules.checkPocket(shop, 'boss', { pocket: 'kbz', counted: 20000 }).entries.length, 0);
  run(rules.hold, { cart: bill(), pieces: 1, total: 38000 }, 'cashier', 'h1');
  run(rules.close, { day: openDay(shop).id, counted: 100000 });
  assert.equal(balance(shop, 'deposits'), -20000);
  run(rules.open);
  run(rules.unhold, { id: 'h1' }, 'cashier');
  const sale = run(rules.sale, { ...bill(), payments: cash(18000), shown: 38000 }, 'cashier');
  assert.deepEqual([balance(shop, 'kbz'), balance(shop, 'deposits'), balance(shop, 'cash')], [20000, 0, 118000]);
  assert.deepEqual(shop.sales.get(sale).payments.map((p) => [p.way, p.amount]), [['kbz', 20000], ['cash', 18000]]);
  refuses(() => rules.sale(shop, 'cashier', { ...bill(), payments: cash(38000) }), /already paid/);
  refuses(() => rules.part(shop, 'cashier', { cart: bill(), ...kbz(100) }), /already paid/);
});

test('4: a part payment given back leaves the books as they were', () => {
  const { shop, run } = smallShop();
  const part = run(rules.part, { cart: bill(), ...kbz(20000), shown: 38000 }, 'cashier');
  refuses(() => rules.part(shop, 'cashier', { cart: bill(), ...kbz(5000), shown: 38000 }), /18,000/);
  refuses(() => rules.part(shop, 'cashier', { cart: bill(), ...kbz(18000), shown: 18000 }), /less than/);
  refuses(() => rules.part(shop, 'cashier', { cart: bill(), way: 'cash', amount: 100 }), /cash/i);
  refuses(() => rules.partBack(shop, 'manager', { bill: 'b1', part }), /owner/);
  run(rules.partBack, { bill: 'b1', part, approvedBy: 'boss' }, 'cashier');
  assert.deepEqual([balance(shop, 'kbz'), balance(shop, 'deposits')], [0, 0]);
  refuses(() => rules.partBack(shop, 'boss', { bill: 'b1', part }), /already/);
  run(rules.sale, { ...bill(), payments: cash(38000), shown: 38000 }, 'cashier');
});

test('5: closing and wallet checks compare with the number that was there when counting began', () => {
  const { shop, run } = smallShop();
  const close = { day: openDay(shop).id, counted: 115000, note: 'x', shown: 100000 };
  run(rules.sale, { lines: [line(SCARF)], payments: cash(15000) });
  refuses(() => rules.close(shop, 'boss', close), /while you counted/);
  run(rules.sale, { lines: [line(SCARF)], payments: [kbz(15000)] });
  refuses(() => rules.checkPocket(shop, 'boss', { pocket: 'kbz', counted: 0, note: 'x', shown: 0 }), /while you/);
  run(rules.close, { ...close, shown: 115000 });
  assert.equal(balance(shop, 'difference'), 0);
});

test('6: of two backups opened at the same time only the first one goes in', async () => {
  const [a, b] = [await window('two-backups'), await window('two-backups')];
  await a.begin(sampleRecords(info));
  await b.run(rules.hold, 'thida', { cart: { lines: [] } });
  await a.run(rules.hold, 'thida', { cart: { lines: [] } });
  const [first, second] = [sampleRecords(SHOPS['depot-48']), sampleRecords(SHOPS['street-19'])];
  const done = await Promise.allSettled([a.replaceWith(first), b.replaceWith(second)]);
  assert.deepEqual(done.map((d) => d.status), ['fulfilled', 'rejected']);
  assert.equal(savedIn('two-backups').length, first.length);
});

test('6: a sale made after the question was asked is not wiped', async () => {
  const [a, b] = [await window('late-sale'), await window('late-sale')];
  await a.begin(sampleRecords(info));
  await b.run(rules.hold, 'thida', { cart: { lines: [] } });
  const seen = a.last;
  await b.run(rules.hold, 'thida', { cart: { lines: [] } });
  await assert.rejects(a.replaceWith(sampleRecords(info), seen), /another window/);
});

test('8: money out of the bank or a wallet needs the owner', () => {
  const { shop, run } = smallShop();
  const { id: order } = delivered({ shop, run });
  const pay = { order, amount: 40000, from: 'bank' };
  refuses(() => rules.paySupplier(shop, 'manager', pay), /^An owner needs/);
  refuses(() => rules.paySupplier(shop, 'manager', { ...pay, approvedBy: 'manager' }), /owner/);
  assert.equal(rules.paySupplier(shop, 'manager', { ...pay, approvedBy: 'boss' }).data.approvedBy, 'boss');
  assert.ok(rules.paySupplier(shop, 'manager', { ...pay, from: 'cash' }));
  refuses(() => rules.expense(shop, 'manager', { kind: 'rent', amount: 100, from: 'bank' }), /owner/);
  assert.ok(rules.expense(shop, 'manager', { kind: 'packing', amount: 100, from: 'cash' }));
  refuses(() => rules.expense(shop, 'boss', { kind: 'rent', amount: 100, from: 'wave' }), /does not use/);
  const sale = run(rules.sale, { lines: [line(SCARF)], payments: [kbz(15000)] });
  const back = { lines: [], back: { sale, lines: [{ index: 0, qty: 1 }] } };
  refuses(() => rules.sale(shop, 'manager', { ...back, payments: [{ way: 'kbz' }] }), /owner/);
  assert.ok(rules.sale(shop, 'manager', { ...back, payments: [{ way: 'cash' }] }));
});

test('9: a cashier cannot write off a damaged piece through an exchange', () => {
  const { shop, run } = smallShop();
  const sale = run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  const swap = (isBad) => ({ lines: [line(SHIRT)], back: { sale, lines: [{ index: 0, qty: 1, damaged: isBad }] } });
  assert.ok(rules.sale(shop, 'cashier', swap(false)));
  refuses(() => rules.sale(shop, 'cashier', swap(true)), /manager/);
  assert.ok(rules.sale(shop, 'cashier', { ...swap(true), approvedBy: 'manager' }));
});

test('11: a return to the supplier uses the debt that was on the screen', () => {
  const { shop, run } = smallShop();
  const { id: order } = delivered({ shop, run });
  const back = { order, index: 0, place: 'store', qty: 1, credit: 6000, shown: 60000 };
  run(rules.paySupplier, { order, amount: 60000, from: 'bank' });
  refuses(() => rules.sendBack(shop, 'boss', back), /another window/);
});

test('12: a set-aside is only cancelled for the money that was on the screen', () => {
  const { shop, run } = smallShop();
  const aside = run(rules.aside, { customer: 'c1', lines: [line(SHIRT)], payments: [{ way: 'cash', amount: 10000 }] });
  run(rules.asidePay, { aside, payments: [{ way: 'cash', amount: 5000 }] });
  refuses(() => rules.asideCancel(shop, 'boss', { aside, shown: 10000 }), /another window/);
  run(rules.asideCancel, { aside, shown: 15000 });
});

test('13: every missing piece is named, and only those are agreed to', () => {
  const { shop, run } = smallShop();
  const cart = { lines: [line(SHIRT, 8), line(SCARF, 5)], payments: cash(400000) };
  const asked = (input) => {
    try {
      rules.sale(shop, 'boss', input);
    } catch (error) {
      return error;
    }
  };
  const { code, list } = asked(cart);
  assert.equal(code, 'oversell');
  assert.deepEqual(list, [{ variant: SHIRT, missing: 1, value: 21000 }, { variant: SCARF, missing: 1, value: 6000 }]);
  assert.equal(asked({ ...cart, sellAnyway: list.slice(0, 1) }).code, 'oversell');
  run(rules.sale, { lines: [line(SCARF)], payments: cash(15000) });
  assert.equal(asked({ ...cart, sellAnyway: list }).list[1].missing, 2);
  run(rules.sale, { ...cart, sellAnyway: asked(cart).list });
  assert.deepEqual([stockOf(shop, SHIRT).all, stockOf(shop, SCARF).all], [0, 0]);
});

test('16: a backup needs every setting, and an older one gets what is new', () => {
  const records = sampleRecords(info);
  for (const key of ['tax', 'cashStep', 'discountLimit', 'exchangeDays', 'lowAt', 'ways', 'levels', 'letters', 'name']) {
    damaged(records, (first) => delete first('settings').data[key], key);
  }
  damaged(records, (first) => (first('settings').data.tax = '5'), 'tax as text');
  const older = structuredClone(records);
  delete older.find((r) => r.type === 'settings').data.refunds;
  assert.ok(fromBackup(toBackup(older)));
});

test('17: a new shop is really empty, and only has what the owner typed', () => {
  const form = {
    name: 'Kyi Lin', phone: '', address: '', owner: 'Kyi', pin: '4821', look: 'paper', tax: 5, cashStep: 100, ways: ['cash', 'wave'],
    refunds: 'money', exchangeDays: 7, money: { cash: 50000, wave: 20000, bank: 300000, kbz: 999 },
    items: [
      { name: 'Linen shirt', group: 'Tops', garment: 'shirt', colours: ['sand', 'sky'], sizes: 'M, L', price: 30000, cost: 17000, pieces: { 'sand M': 2, 'sky L': 1 } },
      { name: '', group: '', garment: 'tee', colours: [], sizes: '', price: 0, cost: null, pieces: {} },
    ],
  };
  const records = newShop(form);
  const shop = rebuild(fromBackup(toBackup(records)));
  assert.deepEqual([balance(shop, 'cash'), balance(shop, 'wave'), balance(shop, 'bank'), balance(shop, 'kbz')], [50000, 20000, 300000, 0]);
  assert.equal(balance(shop, 'stock'), 51000);
  assert.equal(balance(shop, 'owner'), -421000);
  assert.deepEqual([shop.sales.size, Object.keys(shop.customers).length, Object.keys(shop.products).length, shop.journal.length], [0, 0, 1, 1]);
  assert.equal(Object.keys(shop.variants).length, 4);
  assert.equal(shop.settings.letters, 'KL');
  assert.ok(openDay(shop));
  refuses(() => newShop({ ...form, items: [{ ...form.items[0], cost: null }] }), /cost/);
  refuses(() => newShop({ ...form, items: [{ ...form.items[0], colours: [] }] }), /colour/);
  refuses(() => newShop({ ...form, pin: '12' }), /PIN/);
  // A shop with no clothes and no money can open too.
  assert.ok(fromBackup(toBackup(newShop({ ...form, items: [], money: {} }))));
});

test('17: a sample shop can be made for any way of paying', () => {
  for (const ways of [['cash'], ['kbz'], ['wave', 'card']]) {
    const only = { ...info, settings: { ...info.settings, ways } };
    const shop = rebuild(fromBackup(toBackup(sampleRecords(only))));
    assert.ok([...shop.sales.values()].every((s) => s.payments.every((p) => ways.includes(p.way))), ways.join());
  }
});

test('18: the average is what a sale is worth after returns', () => {
  const { shop, run } = smallShop();
  const sale = run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  run(rules.sale, { lines: [], back: { sale, lines: [{ index: 0, qty: 1 }] } });
  assert.equal(counts(shop, daysBack(1)).average, 0);
});

test('19: clothes that came in through a count are part of what we had', () => {
  const { shop, run } = smallShop();
  run(rules.product, one('new'));
  run(rules.count, { place: 'shop', lines: [{ variant: 'new/red/S', expected: 0, counted: 4, cost: 21000 }] });
  run(rules.sale, { lines: [line('new/red/S')], payments: cash(38000) });
  assert.equal(sellThrough(shop, daysBack(1), 'new', 1), 25);
});

test('22: tax is paid out of what we owe, and is no cost', () => {
  const { shop, run } = smallShop({ tax: 5 });
  run(rules.product, item(shop, { price: 105000 }));
  run(rules.sale, { lines: [line(SHIRT)], payments: cash(105000) });
  assert.equal(balance(shop, 'tax'), -5000);
  const { net } = profit(shop, daysBack(1));
  refuses(() => rules.payTax(shop, 'manager', { amount: 5000, from: 'bank' }), /owner/);
  refuses(() => rules.payTax(shop, 'boss', { amount: 5001, from: 'bank' }), /amount/);
  run(rules.payTax, { amount: 5000, from: 'bank', shown: 5000 });
  assert.deepEqual([balance(shop, 'tax'), balance(shop, 'bank'), profit(shop, daysBack(1)).net], [0, 995000, net]);
});

test('23 and 24: calendar days and months are whole, and an open day can cross midnight', () => {
  const at = (...when) => new Date(...when).getTime();
  const of = (kind, now, dates) => Object.values(periodOf(kind, now, dates));
  assert.deepEqual(of('lastMonth', at(2027, 0, 1, 10)), [at(2026, 11, 1), at(2027, 0, 1) - 1]);
  assert.deepEqual(of('lastMonth', at(2027, 1, 1)), [at(2027, 0, 1), at(2027, 1, 1) - 1]);
  assert.deepEqual(of('lastMonth', at(2028, 2, 1, 9)), [at(2028, 1, 1), at(2028, 2, 1) - 1]);
  assert.deepEqual(of('month', at(2027, 0, 5, 9)), [at(2027, 0, 1), at(2027, 0, 5, 9)]);
  assert.deepEqual(of('yesterday', at(2027, 0, 1, 9)), [at(2026, 11, 31), at(2027, 0, 1) - 1]);
  assert.deepEqual(of('dates', at(2027, 0, 1), { from: '2026-12-01', to: '2026-12-31' }), [at(2026, 11, 1), at(2027, 0, 1) - 1]);
  assert.deepEqual(of('dates', at(2027, 0, 1), { from: '2026-12-31', to: '2026-12-01' }), [at(2026, 11, 1), at(2027, 0, 1) - 1]);

  const { shop } = smallShop();
  const save = (rule, input, when) => apply(shop, { id: `n${when}`, at: when, by: 'boss', ...rule(shop, 'boss', input) });
  const evening = at(2026, 11, 31, 23, 55);
  shop.days[0].openedAt = at(2026, 11, 31, 9);
  save(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) }, evening);
  save(rules.sale, { lines: [line(SCARF)], payments: cash(15000) }, evening + 600000);
  const now = evening + 900000;
  assert.equal(profit(shop, periodOf('today', now)).sales, 15000);
  assert.equal(profit(shop, tradingDay(openDay(shop), now)).sales, 53000);
});

test('30: the paper and the rule say the same about money back', () => {
  const { shop, run } = smallShop({ refunds: 'exchange', exchangeDays: 3 });
  const sale = run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  const back = { sale, lines: [{ index: 0, qty: 1 }] };
  refuses(() => rules.sale(shop, 'boss', { lines: [], back }), /money back/);
  refuses(() => rules.sale(shop, 'boss', { lines: [line(SCARF)], back }), /money back/);
  assert.ok(rules.sale(shop, 'cashier', { lines: [line(SHIRT)], back }));
  assert.equal(rules.returnWords(shop.settings), 'Exchange within 3 days. No money back.');
  assert.equal(rules.returnWords({ refunds: 'money', exchangeDays: 1 }), 'Money back or exchange within 1 day.');
  // A shop from before this setting keeps its own words, and the rule follows them.
  assert.equal(rules.returnWords({ exchangeDays: 3, thanks: 'No cash back. Exchange within 3 days.' }), '');
  assert.equal(rules.givesMoneyBack({ thanks: 'No cash back. Exchange within 3 days.' }), false);
  assert.equal(rules.givesMoneyBack({ thanks: 'Come again.' }), true);
});

test('35: a found piece and a piece that came back are not the same story', () => {
  const { shop, run } = smallShop();
  const sale = run(rules.sale, { lines: [line(SCARF)], payments: cash(15000) });
  run(rules.sale, { lines: [line(SHIRT, 8)], back: { sale, lines: [{ index: 0, qty: 1 }] }, payments: cash(400000), sellAnyway: true });
  const why = (variant) => shop.stock[variant].moves.filter((m) => m.qty > 0).at(-1).why;
  assert.deepEqual([why(SHIRT), why(SCARF)], ['found', 'back']);
});

test('a discount of an unknown kind is refused', () => {
  const { shop } = smallShop();
  refuses(() => rules.sale(shop, 'boss', { lines: [line(SHIRT, 1, { kind: 'magic', value: 50 })], payments: cash(38000) }), /discount/);
});

test('a record that fails half way leaves the shop as it was', () => {
  const { shop } = smallShop();
  const bad = { id: 'half', at: 1, by: 'boss', type: 'paySupplier', data: { order: 'nobody', amount: 1 } };
  assert.throws(() => apply(shop, bad));
  const ghost = { id: 'ghost', at: 1, by: 'boss', type: 'supplier', data: { id: 's9', name: 'X' }, moves: [{ variant: 'nobody', place: 'shop', qty: 1, value: 0 }] };
  assert.throws(() => apply(shop, ghost));
  assert.deepEqual([shop.seen.has('half'), shop.seen.has('ghost'), shop.suppliers.s9], [false, false, undefined]);
});

test('a save that breaks half way changes nothing', async () => {
  const log = await window('power-cut');
  await log.begin(sampleRecords(info));
  const before = savedIn('power-cut').length;
  const twice = sampleRecords(SHOPS['depot-48']);
  await assert.rejects(log.replaceWith([...twice, twice[0]]));
  assert.equal(savedIn('power-cut').length, before);
  assert.ok(await log.run(rules.hold, 'thida', { cart: { lines: [] } }));
});

test('money that is not a number is not turned into one', () => {
  for (const text of ['-50,000', '−5', 'abc', '5k', '1.2.3']) assert.equal(isMoneyText(text), false, text);
  for (const text of ['', '45,600', '45.600', '45600.00', '၄၅၆၀၀', '1.250.000']) assert.equal(isMoneyText(text), true, text);
});

test('with many customers the spending is still right', () => {
  const shop = rebuild(sampleRecords(info));
  for (const id of Object.keys(shop.customers)) {
    const slow = [...shop.sales.values()].reduce((n, s) => {
      const bought = s.customer === id ? s.total : 0;
      const old = s.back && shop.sales.get(s.back.sale);
      return n + bought - (old?.customer === id ? s.back.lines.reduce((m, l) => m + l.total, 0) : 0);
    }, 0);
    assert.equal(rules.spentBy(shop, id), slow);
  }
});

// ---------- The last round. The numbers in the names are the ones from the review. ----------

const refusal = (work) => {
  try {
    work();
  } catch (error) {
    return error;
  }
};
const su = { id: 'c2', name: 'Su', phone: '09770001002' };

test('last 1: a part payment stays with its customer and its clothes', () => {
  const { shop, run } = smallShop();
  run(rules.customer, su);
  const may = { ...bill(), customer: 'c1' };
  run(rules.part, { cart: may, ...kbz(10000), shown: 38000 }, 'cashier');
  const others = [{ customer: 'c2' }, { lines: [line(SCARF)] }, { lines: [line(SHIRT, 2)] }, { off: { kind: 'percent', value: 5 } }];
  for (const change of others) {
    const cart = { ...may, ...change };
    refuses(() => rules.sale(shop, 'cashier', { ...cart, payments: cash(100000) }), /money for this bill/i);
    refuses(() => rules.part(shop, 'cashier', { cart, ...kbz(100) }), /money for this bill/i);
    refuses(() => rules.hold(shop, 'cashier', { cart }), /money for this bill/i);
  }
  run(rules.sale, { ...may, payments: cash(28000), shown: 38000 }, 'cashier');
  assert.equal(balance(shop, 'deposits'), 0);
});

test('last 2: one bill in two windows is one sale, also after its money was given back', () => {
  const { shop, run } = smallShop();
  const part = run(rules.part, { cart: bill(), ...kbz(10000), shown: 38000 }, 'cashier');
  run(rules.partBack, { bill: 'b1', part });
  run(rules.sale, { ...bill(), payments: cash(38000), shown: 38000 }, 'cashier');
  refuses(() => rules.sale(shop, 'cashier', { ...bill(), id: 'y', payments: cash(38000), shown: 38000 }), /already paid/);
  refuses(() => rules.hold(shop, 'cashier', { cart: bill() }), /already paid/);
  assert.equal(shop.sales.size, 1);
  // Setting the bill aside finishes it too.
  const again = { ...bill(), bill: 'b2', customer: 'c1' };
  run(rules.aside, { ...again, payments: [{ way: 'cash', amount: 1000 }] });
  refuses(() => rules.sale(shop, 'cashier', { ...again, payments: cash(38000) }), /already/);
});

test('last 3: the change is only given for the money that was on the screen', () => {
  const { shop, run } = smallShop();
  const pay = { ...bill(), payments: cash(38000), shown: 38000, seen: [] };
  const part = run(rules.part, { cart: bill(), ...kbz(10000), shown: 38000 }, 'cashier');
  refuses(() => rules.sale(shop, 'cashier', pay), /another window/);
  assert.equal(rules.sale(shop, 'cashier', { ...pay, seen: [part], payments: cash(28000) }).data.change, 0);
});

test('last 4: a backup with a damaged part is refused, whatever the part is', () => {
  const records = sampleRecords(info);
  const add = (type, data) => (first, list) => list.push({ id: 'extra', at: Date.now(), by: 'thida', type, data });
  damaged(records, (first, list) => list.splice(0, list.length, ...list.filter((r) => ['settings', 'staff'].includes(r.type))), 'only the owner is left');
  damaged(records, (first) => (first('product').data.variants[0].code = 123456), 'a barcode that is a number');
  damaged(records, (first) => (first('sale').at = Number.MAX_SAFE_INTEGER), 'a day that does not exist');
  damaged(records, (first) => (first('aside').data.collectBy = 'bad'), 'a collection day that does not exist');
  damaged(records, (first) => (first('sale', (r) => r.data.back).moves.find((m) => m.why).why = 'new'), 'another reason');
  damaged(records, (first) => (first('product').data.name = 5), 'a name that is a number');
  damaged(records, (first) => (first('customer').data.name = { a: 1 }), 'a name that is a list');
  damaged(records, (first) => (first('sale').data.note = {}), 'a note that is a list');
  for (const lines of [[null], [{ variant: 'ghost', qty: 1 }], [{ variant: 'shirt/sand/M', qty: 0 }], [{ variant: 'shirt/sand/M', qty: 1, off: 5 }]]) {
    damaged(records, add('hold', { cart: { lines } }), JSON.stringify(lines));
  }
  damaged(records, add('hold', { cart: { lines: [], customer: 'ghost' } }), 'held for nobody');
  damaged(records, add('hold', { cart: { lines: [], back: { sale: 'ghost', lines: [] } } }), 'held with a lost receipt');
});

test('last 4: a backup knows how many records it had', () => {
  const records = sampleRecords(info);
  const file = JSON.parse(toBackup(records));
  const open = (changes) => fromBackup(JSON.stringify({ ...file, ...changes }));
  assert.equal(open({}).length, records.length);
  assert.throws(() => open({ records: records.slice(0, -5) }), /damaged/, 'the end is missing');
  assert.throws(() => open({ records: records.map((r, i) => (i === 9 ? { ...r, at: r.at + 1 } : r)) }), /damaged/, 'one time is different');
  // A file from before this round has no count. It still opens, and the screen says that nobody can check it.
  assert.equal(readBackup(JSON.stringify({ app: 'zx-pos', version: 1, records })).isWhole, null);
  assert.equal(readBackup(JSON.stringify(file)).isWhole, true);
});

test('last 5: a damaged open bill is seen before anybody uses it', () => {
  const { shop } = smallShop();
  assert.ok(rules.isCart(shop, bill()));
  for (const bad of [null, 5, {}, { lines: [null] }, { lines: [line('ghost')] }, { ...bill(), off: 7 }, { ...bill(), back: { sale: 'ghost', lines: [] } }]) {
    assert.equal(rules.isCart(shop, bad), false, JSON.stringify(bad));
  }
});

test('last 7: last month stays the same when this month sells or buys', () => {
  const { shop } = smallShop();
  const [december, january] = [new Date(2026, 11, 15).getTime(), new Date(2027, 0, 1, 10).getTime()];
  shop.stock[SHIRT].moves.forEach((m) => (m.at = new Date(2026, 10, 20).getTime()));
  let n = 0;
  const save = (rule, input, at) => apply(shop, { id: `m${(n += 1)}`, at, by: 'boss', ...rule(shop, 'boss', input) });
  save(rules.sale, { lines: [line(SHIRT, 2)], payments: cash(76000) }, december);
  const lastMonth = periodOf('lastMonth', january);
  assert.equal(sellThrough(shop, lastMonth, 'shirt', 2), 29);
  save(rules.sale, { lines: [line(SHIRT, 2)], payments: cash(76000) }, january);
  assert.equal(sellThrough(shop, lastMonth, 'shirt', 2), 29);
  save(rules.order, { supplier: 's1', lines: [{ variant: SHIRT, qty: 10, cost: 1 }] }, january);
  save(rules.receive, { order: `m${n}`, lines: [{ index: 0, qty: 10 }], place: 'store' }, january);
  assert.equal(sellThrough(shop, lastMonth, 'shirt', 2), 29);
});

test('last 9: money only leaves from the balance that was on the screen', () => {
  const { shop, run } = smallShop({ tax: 5 });
  const { id: order } = delivered({ shop, run });
  run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  const had = balance(shop, 'bank');
  run(rules.expense, { kind: 'rent', amount: 25000, from: 'bank', had });
  refuses(() => rules.transfer(shop, 'boss', { from: 'bank', to: 'cash', amount: 100, had }), /while you/);
  refuses(() => rules.expense(shop, 'boss', { kind: 'rent', amount: 100, from: 'bank', had }), /while you/);
  refuses(() => rules.payTax(shop, 'boss', { amount: 100, from: 'bank', had }), /while you/);
  refuses(() => rules.paySupplier(shop, 'boss', { order, amount: 100, from: 'bank', had }), /while you/);
});

test('last 10: a manager agrees before the first wallet money is taken', () => {
  const { shop, run } = smallShop();
  const cheap = { ...bill([line(SHIRT, 1, { kind: 'percent', value: 20 })]) };
  const first = { cart: cheap, ...kbz(20000), shown: 30400 };
  refuses(() => rules.part(shop, 'cashier', first), /manager/);
  assert.equal(refusal(() => rules.part(shop, 'manager', { cart: { ...bill([line(SHIRT, 9)]) }, ...kbz(100) })).code, 'oversell');
  run(rules.part, { ...first, approvedBy: 'manager' }, 'cashier');
  // The same bill does not need the PIN again.
  run(rules.sale, { ...cheap, payments: cash(10400), shown: 30400 }, 'cashier', 'done');
  assert.equal(shop.sales.get('done').approvedBy, 'manager');
});

test('last 10: a yes to a discount is not a yes to missing pieces', () => {
  const { shop, run } = smallShop();
  const cheap = { ...bill([line(SHIRT, 7, { kind: 'percent', value: 20 })]) };
  run(rules.part, { cart: cheap, ...kbz(20000), approvedBy: 'manager' }, 'cashier');
  run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  const finish = { ...cheap, payments: cash(500000) };
  const { code, list } = refusal(() => rules.sale(shop, 'cashier', finish));
  assert.equal(code, 'oversell');
  refuses(() => rules.sale(shop, 'cashier', { ...finish, sellAnyway: list }), /manager/);
});

test('last 10: a yes is over when its money was given back', () => {
  const { shop, run } = smallShop();
  const off = (value) => bill([line(SHIRT, 1, { kind: 'percent', value })]);
  const part = run(rules.part, { cart: off(20), ...kbz(5000), approvedBy: 'manager' }, 'cashier');
  run(rules.partBack, { bill: 'b1', part });
  refuses(() => rules.sale(shop, 'cashier', { ...off(90), payments: cash(38000) }), /manager/);
});

test('last 11: the owner agrees before anybody hands wallet money back', () => {
  const { shop, run } = smallShop();
  const part = run(rules.part, { cart: bill(), ...kbz(10000) }, 'cashier');
  const back = { bill: 'b1', part, ask: true };
  assert.equal(refusal(() => rules.partBack(shop, 'cashier', back)).code, 'approval');
  assert.equal(refusal(() => rules.partBack(shop, 'cashier', { ...back, approvedBy: 'boss' })).code, 'sure');
  assert.ok(rules.partBack(shop, 'cashier', { ...back, approvedBy: 'boss', ask: false }));
});

test('last 12: a form that is older than the record cannot bring old values back', () => {
  const { shop, run } = smallShop();
  const old = shop.products.shirt;
  run(rules.product, item(shop, { price: 40000 }));
  refuses(() => rules.product(shop, 'boss', { ...item(shop, { price: 38000 }), was: old }), /another window/);
  assert.equal(rules.product(shop, 'boss', { ...item(shop), was: shop.products.shirt }).data.was, undefined);
  const su3 = shop.staff.cashier;
  run(rules.staff, { ...su3, active: false });
  refuses(() => rules.staff(shop, 'boss', { ...su3, name: 'Su', was: su3 }), /another window/);
  const may = shop.customers.c1;
  run(rules.customer, { ...may, name: 'May Thu' });
  refuses(() => rules.customer(shop, 'boss', { ...may, was: may }), /another window/);
});

test('last 14: a form from before the day was closed cannot save into the next day', async () => {
  const log = await window('next-day');
  await log.begin(sampleRecords(info));
  const { id: day } = openDay(log.shop);
  const form = { kind: 'packing', amount: 100, from: 'cash', day };
  await log.run(rules.expense, 'thida', form);
  await log.run(rules.close, 'thida', { day, counted: balance(log.shop, 'cash') });
  await log.run(rules.open, 'thida');
  await assert.rejects(log.run(rules.expense, 'thida', form), /day was closed/);
});

test('last 15 and 16: a half written item is not thrown away, and the drawer is always a drawer', () => {
  const form = {
    name: 'Kyi Lin', phone: '', address: '', owner: 'Kyi', pin: '4821', look: 'paper', tax: 0, cashStep: 50, ways: ['kbz'],
    refunds: 'money', exchangeDays: 7, money: { cash: 100000, wave: 5 }, items: [],
  };
  const shirt = { name: '', group: '', garment: 'shirt', colours: ['sand'], sizes: 'M', price: 30000, cost: 10000, pieces: { 'sand M': 5 } };
  refuses(() => newShop({ ...form, items: [shirt] }), /name/);
  refuses(() => newShop({ ...form, items: [{ ...shirt, colours: [], price: 0, cost: null, pieces: {}, group: 'Tops' }] }), /name/);
  const shop = rebuild(newShop({ ...form, items: [{ ...shirt, colours: [], price: 0, cost: null, pieces: {} }] }));
  assert.deepEqual([balance(shop, 'cash'), balance(shop, 'wave')], [100000, 0]);
});

test('last 18: the person who agreed is in the record', () => {
  const { shop, run } = smallShop();
  const aside = run(rules.aside, { customer: 'c1', lines: [line(SHIRT)], payments: [{ way: 'kbz', amount: 5000 }] });
  assert.equal(rules.asideCancel(shop, 'cashier', { aside, way: 'kbz', approvedBy: 'boss' }).data.approvedBy, 'boss');
  const record = rules.customer(shop, 'cashier', { ...shop.customers.c1, name: 'May Thu', approvedBy: 'manager' });
  assert.equal(record.data.approvedBy, 'manager');
  run(rules.customer, { ...shop.customers.c1, name: 'May Thu', approvedBy: 'manager' }, 'cashier');
  assert.equal(shop.customers.c1.approvedBy, undefined);
});

test('last 19: an old receipt keeps the return rule it was sold with', () => {
  const { shop, run } = smallShop({ refunds: 'money' });
  const sale = run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  run(rules.settings, { refunds: 'exchange', exchangeDays: 1 });
  const later = run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  const all = (id) => ({ lines: [], back: { sale: id, lines: [{ index: 0, qty: 1 }] } });
  assert.ok(rules.sale(shop, 'boss', all(sale)));
  refuses(() => rules.sale(shop, 'boss', all(later)), /money back/);
  assert.equal(rules.returnWords(rules.termsOf(shop, shop.sales.get(sale))), 'Money back or exchange within 7 days.');
});

test('last 22: the next order starts from the price of the supplier, without transport', () => {
  const { shop, run } = smallShop();
  const order = run(rules.order, { supplier: 's1', lines: [{ variant: 'scarf/pink/One size', qty: 10, cost: 20000 }] });
  run(rules.receive, { order, lines: [{ index: 0, qty: 10 }], place: 'store', freight: 20000 });
  assert.equal(rules.supplierPrice(shop, SCARF), 20000);
  assert.equal(rules.supplierPrice(shop, SHIRT), 21000);
});

test('last 25: a set-aside cannot end before it starts', () => {
  const { shop } = smallShop();
  const keep = (collectBy) => rules.aside(shop, 'boss', { customer: 'c1', lines: [line(SHIRT)], payments: [{ way: 'cash', amount: 1000 }], collectBy });
  for (const day of [Date.now() - 1000, NaN, 'bad']) refuses(() => keep(day), /day/);
  assert.ok(keep(Date.now() + 1000));
});

test('last 35: the shop knows how many records the last backup file had', () => {
  const { shop, run } = smallShop();
  run(rules.backup, { records: shop.seen.size });
  assert.equal(sinceBackup(shop), 0);
  run(rules.hold, { cart: { lines: [] } });
  assert.equal(sinceBackup(shop), 1);
});

test('an old Setup form cannot bring back old member levels', () => {
  const { shop, run } = smallShop();
  run(rules.settings, { levels: [{ name: 'Linen', from: 100000, percent: 5 }] });
  const was = structuredClone(shop.settings);
  const [linen] = was.levels;
  run(rules.settings, { levels: [{ ...linen, percent: 7 }], was });
  refuses(() => rules.settings(shop, 'boss', { levels: [{ ...linen, from: 200000 }], was }), /another window/);
  // Another field of the same old form is fine.
  assert.deepEqual(rules.settings(shop, 'boss', { phone: '09770001222', was }).data, { phone: '09770001222' });
  assert.equal(shop.settings.levels[0].percent, 7);
});

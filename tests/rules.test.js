import { counts, daysBack } from '../engine/reports.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balance, openDay, stockOf } from '../engine/state.js';
import * as rules from '../engine/rules.js';
import { cash, line, SCARF, SHIRT, smallShop } from './helpers.js';

const refuses = (work, words) => assert.throws(work, (error) => words.test(error.message));

test('a sale moves stock, money and cost together', () => {
  const { shop, run } = smallShop();
  const id = run(rules.sale, {
    lines: [line(SHIRT, 2), line(SCARF)], off: { kind: 'percent', value: 10 }, payments: cash(90000),
  });
  assert.equal(shop.sales.get(id).change, 8100);
  assert.equal(balance(shop, 'cash'), 181900);
  assert.equal(balance(shop, 'sales'), -81900);
  assert.equal(balance(shop, 'cost'), 48000);
  assert.equal(stockOf(shop, SHIRT).shop, 3);
});

test('prices already include tax, and a full return takes the tax back', () => {
  const { shop, run } = smallShop({ tax: 5 });
  const id = run(rules.sale, { lines: [line(SHIRT, 2), line(SCARF)], payments: cash(100000) });
  assert.equal(balance(shop, 'tax'), -4333);
  const lines = [{ index: 0, qty: 2 }, { index: 1, qty: 1 }];
  run(rules.sale, { lines: [], back: { sale: id, lines }, payments: [{ way: 'cash' }] });
  assert.equal(balance(shop, 'tax'), 0);
  assert.equal(balance(shop, 'cost'), 0);
  assert.equal(balance(shop, 'cash'), 100000);
});

test('cash can round down, and the difference is written down', () => {
  const { shop, run } = smallShop();
  run(rules.sale, { lines: [line(SHIRT, 1, { kind: 'amount', value: 42 })], payments: cash(40000) });
  assert.equal(balance(shop, 'cash'), 137950);
  assert.equal(balance(shop, 'rounding'), 8);
});

test('the same tap twice is one sale', () => {
  const { shop, run } = smallShop();
  const cart = { lines: [line(SHIRT)], payments: cash(38000) };
  run(rules.sale, cart, 'boss', 'tap');
  run(rules.sale, cart, 'boss', 'tap');
  assert.equal(shop.sales.size, 1);
  assert.equal(stockOf(shop, SHIRT).all, 6);
});

test('nobody can bring back more than they bought', () => {
  const { shop, run } = smallShop();
  const id = run(rules.sale, { lines: [line(SHIRT, 2)], payments: cash(76000) });
  const back = (qty) => ({ lines: [], back: { sale: id, lines: [{ index: 0, qty }] }, payments: [{ way: 'cash' }] });
  refuses(() => rules.sale(shop, 'boss', back(3)), /more than the customer bought/);
  run(rules.sale, back(1));
  refuses(() => rules.sale(shop, 'boss', back(2)), /more than the customer bought/);
  const twice = { lines: [], back: { sale: id, lines: [{ index: 0, qty: 1 }, { index: 0, qty: 1 }] } };
  refuses(() => rules.sale(shop, 'boss', twice), /there twice/);
});

test('an exchange takes only the difference', () => {
  const { shop, run } = smallShop();
  const id = run(rules.sale, { lines: [line(SCARF)], payments: cash(15000) });
  run(rules.sale, {
    lines: [line(SHIRT)], back: { sale: id, lines: [{ index: 0, qty: 1 }] }, payments: cash(23000),
  }, 'cashier');
  assert.equal(balance(shop, 'cash'), 138000);
  assert.equal(stockOf(shop, SCARF).shop, 4);
});

test('a cashier cannot hide a refund inside a small exchange', () => {
  const { shop, run } = smallShop();
  const id = run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  const cart = {
    lines: [line(SCARF)], back: { sale: id, lines: [{ index: 0, qty: 1 }] }, payments: [{ way: 'cash' }],
  };
  refuses(() => rules.sale(shop, 'cashier', cart), /manager needs to approve/);
  assert.ok(rules.sale(shop, 'cashier', { ...cart, approvedBy: 'manager' }));
  refuses(() => rules.sale(shop, 'cashier', { ...cart, approvedBy: 'cashier' }), /manager/);
});

test('a damaged return is counted but worth nothing', () => {
  const { shop, run } = smallShop();
  const id = run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  const lines = [{ index: 0, qty: 1, damaged: true }];
  run(rules.sale, { lines: [], back: { sale: id, lines }, payments: [{ way: 'cash' }] });
  assert.equal(stockOf(shop, SHIRT).bad, 1);
  assert.equal(stockOf(shop, SHIRT).all, 6);
  assert.equal(balance(shop, 'loss'), 21000);
});

test('a big discount needs a manager, a member discount does not', () => {
  const { shop, run } = smallShop({ levels: [{ name: 'Silk', from: 30000, percent: 20 }] });
  const cart = { lines: [line(SHIRT)], off: { kind: 'percent', value: 15 }, payments: cash(38000) };
  refuses(() => rules.sale(shop, 'cashier', cart), /manager/);
  run(rules.sale, { lines: [line(SHIRT)], customer: 'c1', payments: cash(38000) }, 'cashier');
  run(rules.sale, { lines: [line(SHIRT)], customer: 'c1', payments: cash(38000) }, 'cashier');
  assert.equal([...shop.sales.values()].at(-1).total, 30400);
});

test('selling a piece the system cannot see needs approval and corrects the count', () => {
  const { shop, run } = smallShop();
  const cart = { lines: [line(SCARF, 5)], payments: cash(75000) };
  refuses(() => rules.sale(shop, 'boss', cart), /shows 4 left/);
  refuses(() => rules.sale(shop, 'cashier', { ...cart, sellAnyway: true }), /manager/);
  run(rules.sale, { ...cart, sellAnyway: true });
  assert.equal(stockOf(shop, SCARF).all, 0);
  assert.equal(stockOf(shop, SCARF).value, 0);
  assert.equal(balance(shop, 'loss'), -6000);
});

test('the caller cannot choose the price', () => {
  const { shop } = smallShop();
  const cart = { lines: [{ ...line(SHIRT), price: 1 }], payments: cash(38000) };
  assert.equal(rules.sale(shop, 'boss', cart).data.total, 38000);
});

test('average cost mixes old and new, with transport inside', () => {
  const { shop, run } = smallShop();
  const order = run(rules.order, { supplier: 's1', lines: [{ variant: SCARF, qty: 4, cost: 8000 }] });
  run(rules.receive, { order, lines: [{ index: 0, qty: 2 }], place: 'store', freight: 2000 });
  assert.equal(stockOf(shop, SCARF).value, 42000);
  assert.equal(shop.orders[order].open, true);
  assert.equal(shop.orders[order].owed, 16000);
  refuses(() => rules.receive(shop, 'boss', { order, lines: [{ index: 0, qty: 3 }], place: 'store' }), /ordered/);
  run(rules.paySupplier, { order, amount: 16000, from: 'bank' });
  assert.equal(balance(shop, 'suppliers'), 0);
});

test('setting aside, paying and collecting', () => {
  const { shop, run } = smallShop();
  const id = run(rules.aside, { customer: 'c1', lines: [line(SHIRT)], payments: [{ way: 'cash', amount: 10000 }] });
  assert.deepEqual([stockOf(shop, SHIRT).shop, stockOf(shop, SHIRT).aside], [4, 1]);
  assert.equal(balance(shop, 'sales'), 0);
  run(rules.asidePay, { aside: id, payments: [{ way: 'kbz', amount: 8000 }] });
  run(rules.product, {
    id: 'shirt', name: 'shirt', group: 'Tops', price: 45000, active: true,
    variants: [{ id: SHIRT, colour: 'sand', size: 'M', code: '2001', active: true }],
  });
  run(rules.asideCollect, { aside: id, payments: cash(20000) });
  assert.equal(balance(shop, 'sales'), -38000);
  assert.equal(balance(shop, 'deposits'), 0);
  refuses(() => rules.asideCollect(shop, 'boss', { aside: id }), /already finished/);
});

test('cancelling a set-aside gives the money back, minus a fee', () => {
  const { shop, run } = smallShop();
  const id = run(rules.aside, { customer: 'c1', lines: [line(SHIRT)], payments: [{ way: 'cash', amount: 10000 }] });
  run(rules.asideCancel, { aside: id, fee: 2000 });
  assert.equal(balance(shop, 'cash'), 102000);
  assert.equal(balance(shop, 'fees'), -2000);
  assert.equal(stockOf(shop, SHIRT).shop, 5);
});

test('sales made while counting do not create false losses', () => {
  const { shop, run } = smallShop();
  const counted = { variant: SHIRT, expected: 5, counted: 5 };
  run(rules.sale, { lines: [line(SHIRT)], payments: cash(38000) });
  const first = run(rules.count, { place: 'shop', lines: [counted] });
  assert.equal(stockOf(shop, SHIRT).shop, 4);
  run(rules.count, { place: 'shop', lines: [{ variant: SHIRT, expected: 4, counted: 3, lastCount: first }] });
  assert.equal(balance(shop, 'loss'), 21000);
});

test('closing the day needs a reason when the cash is different', () => {
  const { shop, run } = smallShop();
  refuses(() => rules.close(shop, 'boss', { day: openDay(shop).id, counted: 98000 }), /different/);
  run(rules.close, { day: openDay(shop).id, counted: 98000, note: 'Wrong change', toBank: 50000 });
  assert.equal(openDay(shop), undefined);
  assert.equal(balance(shop, 'cash'), 48000);
  assert.equal(balance(shop, 'difference'), 2000);
  refuses(() => rules.sale(shop, 'boss', { lines: [line(SHIRT)] }), /Open the day/);
});

test('staff can only do their own work', () => {
  const { shop } = smallShop();
  refuses(() => rules.expense(shop, 'cashier', { kind: 'rent', amount: 1, from: 'cash' }), /manager/);
  refuses(() => rules.settings(shop, 'manager', { name: 'Mine' }), /owner/);
  refuses(() => rules.staff(shop, 'boss', { ...shop.staff.boss, role: 'cashier' }), /at least one owner/);
  refuses(() => rules.transfer(shop, 'boss', { from: 'cash', to: 'bank', amount: 999999 }), /not enough/);
});

// ---------- Found by our reviewer. Each test uses the numbers from the review. ----------

test('a new member level does not change the price of a set-aside', () => {
  const { shop, run } = smallShop({ levels: [{ name: 'Silk', from: 30000, percent: 10 }] });
  const id = run(rules.aside, { customer: 'c1', lines: [line(SHIRT)], payments: [{ way: 'cash', amount: 36000 }] });
  run(rules.sale, { customer: 'c1', lines: [line(SHIRT)], payments: cash(38000) });
  const collected = run(rules.asideCollect, { aside: id, payments: cash(5000) }, 'cashier');
  assert.deepEqual([shop.sales.get(collected).due, shop.sales.get(collected).change], [2000, 3000]);
});

test('a cashier cannot close with missing cash or send money to the bank alone', () => {
  const { shop, run } = smallShop();
  const day = openDay(shop).id;
  refuses(() => rules.close(shop, 'cashier', { day, counted: 0, note: 'x' }), /manager/);
  refuses(() => rules.close(shop, 'cashier', { day, counted: 100000, toBank: 50000 }), /manager/);
  run(rules.close, { day, counted: 100000 }, 'cashier');
  run(rules.open);
  refuses(() => rules.close(shop, 'boss', { day, counted: 100000 }), /already closed/);
});

test('transport for free samples is still paid', () => {
  const { shop, run } = smallShop();
  const order = run(rules.order, { supplier: 's1', lines: [{ variant: SCARF, qty: 3, cost: 0 }] });
  run(rules.receive, { order, lines: [{ index: 0, qty: 3 }], place: 'store', freight: 3000 });
  assert.equal(balance(shop, 'cash'), 97000);
  assert.equal(stockOf(shop, SCARF).value, 27000);
});

test('new clothes need a cost when they are counted in', () => {
  const { shop, run } = smallShop();
  const id = 'dress/red/S';
  run(rules.product, { id: 'dress', name: 'dress', group: 'Tops', price: 30000, active: true, variants: [{ id, colour: 'red', size: 'S', code: '9', active: true }] });
  const counted = { variant: id, expected: 0, counted: 10 };
  refuses(() => rules.count(shop, 'boss', { place: 'shop', lines: [counted] }), /cost you/);
  run(rules.count, { place: 'shop', lines: [{ ...counted, cost: 18000 }] });
  assert.equal(stockOf(shop, id).value, 180000);
  assert.equal(balance(shop, 'loss'), 0);
});

test('two people cannot count away the same missing piece', () => {
  const { shop, run } = smallShop();
  const lines = [{ variant: SHIRT, expected: 5, counted: 4 }];
  run(rules.count, { place: 'shop', lines });
  refuses(() => rules.count(shop, 'boss', { place: 'shop', lines }), /somebody else/);
  assert.equal(stockOf(shop, SHIRT).shop, 4);
});

test('an order can end when the rest never comes', () => {
  const { shop, run } = smallShop();
  const order = run(rules.order, { supplier: 's1', lines: [{ variant: SHIRT, qty: 5, cost: 20000 }] });
  run(rules.receive, { order, lines: [{ index: 0, qty: 2 }], place: 'store' });
  refuses(() => rules.receive(shop, 'boss', { order, lines: [], place: 'store' }), /what arrived/);
  run(rules.receive, { order, lines: [], place: 'store', last: true });
  assert.deepEqual([shop.orders[order].open, shop.orders[order].owed], [false, 40000]);
});

test('a refund is never more than the customer paid', () => {
  const { shop, run } = smallShop();
  const odd = { id: 'shirt', name: 'shirt', group: 'Tops', price: 10049, active: true, variants: [{ id: SHIRT, colour: 'sand', size: 'M', code: '2001', active: true }] };
  run(rules.product, odd);
  const sale = run(rules.sale, { lines: [line(SHIRT)], payments: cash(10000) });
  run(rules.transfer, { from: 'bank', to: 'kbz', amount: 50000 });
  const back = run(rules.sale, { lines: [], back: { sale, lines: [{ index: 0, qty: 1 }] }, payments: [{ way: 'kbz' }] });
  assert.equal(shop.sales.get(back).due, -10000);
  assert.equal(balance(shop, 'rounding'), 0);
  assert.equal(balance(shop, 'kbz'), 40000);
});

test('the cost of a sale does not depend on the room', () => {
  const costWhen = (inStore) => {
    const { shop, run } = smallShop();
    run(rules.count, { place: 'shop', lines: [{ variant: SCARF, expected: 4, counted: 0 }] });
    const order = run(rules.order, { supplier: 's1', lines: [{ variant: SCARF, qty: 3, cost: 6000 }] });
    run(rules.receive, { order, lines: [{ index: 0, qty: 3 }], place: 'shop', freight: 2 });
    if (inStore) run(rules.move, { lines: [{ variant: SCARF, qty: inStore }], from: 'shop', to: 'store' });
    const sale = run(rules.sale, { lines: [line(SCARF, 2)], payments: cash(30000) });
    return shop.sales.get(sale).lines[0].cost;
  };
  assert.deepEqual([costWhen(0), costWhen(1), costWhen(2)], [12001, 12001, 12001]);
});

test('the discount limit is exact', () => {
  const { shop } = smallShop({ cashStep: 1 });
  const sell = (value) => rules.sale(shop, 'cashier', { lines: [line(SHIRT)], off: { kind: 'amount', value }, payments: cash(38000) });
  assert.ok(sell(3800));
  refuses(() => sell(3801), /manager/);
});

test('hidden clothes cannot be sold, and a held bill opens once', () => {
  const { shop, run } = smallShop();
  const held = run(rules.hold, { cart: { lines: [line(SHIRT)] } });
  run(rules.unhold, { id: held });
  refuses(() => rules.unhold(shop, 'boss', { id: held }), /already opened/);
  run(rules.product, { ...shop.products.shirt, active: false, variants: [shop.variants[SHIRT]] });
  refuses(() => rules.sale(shop, 'boss', { lines: [line(SHIRT)], payments: cash(38000) }), /not for sale/);
});

test('sending clothes back to the supplier, before and after we paid', () => {
  const { shop, run } = smallShop();
  const order = run(rules.order, { supplier: 's1', lines: [{ variant: SCARF, qty: 10, cost: 6000 }] });
  run(rules.receive, { order, lines: [{ index: 0, qty: 10 }], place: 'store' });
  const sendBack = (qty, credit) => ({ order, index: 0, place: 'store', qty, credit });
  run(rules.sendBack, sendBack(1, 6000));
  assert.equal(shop.orders[order].owed, 54000);
  run(rules.paySupplier, { order, amount: 54000, from: 'bank' });
  run(rules.sendBack, sendBack(1, 6000));
  assert.deepEqual([shop.orders[order].owed, balance(shop, 'cash')], [0, 106000]);
  refuses(() => rules.sendBack(shop, 'boss', sendBack(9, 0)), /more than this order/);
});

test('a return counts against the person who bought it', () => {
  const { shop, run } = smallShop();
  run(rules.customer, { id: 'c2', name: 'Su', phone: '09770001002' });
  const sale = run(rules.sale, { customer: 'c1', lines: [line(SHIRT)], payments: cash(38000) });
  run(rules.sale, { customer: 'c2', lines: [], back: { sale, lines: [{ index: 0, qty: 1 }] } });
  assert.deepEqual([rules.spentBy(shop, 'c1'), rules.spentBy(shop, 'c2')], [0, 0]);
  assert.equal(counts(shop, daysBack(1)).pieces, 0);
});

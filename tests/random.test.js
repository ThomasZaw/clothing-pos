import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rehearse } from '../engine/check.js';
import { fromBackup, toBackup } from '../engine/log.js';
import { sum } from '../engine/money.js';
import { byDay, daysBack, owned, profit } from '../engine/reports.js';
import { apply, balance, rebuild, stockOf, openDay } from '../engine/state.js';
import * as rules from '../engine/rules.js';
import { SHOPS } from '../shops/index.js';
import { sampleRecords } from '../shops/sample.js';
import { barcodeWidths } from '../engine/barcode.js';

// These things must be true in every shop, at any moment, whatever people did.
function mustBeTrue(shop) {
  assert.equal(sum(Object.values(shop.balances)), 0);
  assert.equal(balance(shop, 'stock'), sum(Object.values(shop.stock), (s) => s.value));
  for (const [variant, stock] of Object.entries(shop.stock)) {
    for (const place of ['shop', 'store', 'aside', 'bad']) {
      assert.ok(stock[place] >= 0, `${variant} went below zero`);
      const history = stock.moves.filter((m) => m.place === place);
      assert.equal(sum(history, (m) => m.qty), stock[place]);
    }
    if (stockOf(shop, variant).all === 0) assert.equal(stock.value, 0, `${variant} left value behind`);
  }
  assert.equal(0 - balance(shop, 'suppliers'), sum(Object.values(shop.orders), (o) => o.owed));
  const waiting = Object.values(shop.asides).filter((a) => a.status === 'waiting');
  const parts = Object.values(shop.bills).flatMap((b) => b.parts);
  assert.equal(0 - balance(shop, 'deposits'), sum(waiting, (a) => a.paid) + sum(parts, (p) => p.amount));
}

test('all sample shops balance, and reports agree with each other', () => {
  for (const info of Object.values(SHOPS)) {
    const shop = rebuild(sampleRecords(info));
    mustBeTrue(shop);
    const all = { from: 0, to: Date.now() };
    const month = daysBack(30);
    assert.equal(sum(byDay(shop, month), (d) => d.amount), profit(shop, month).sales);
    assert.equal(owned(shop).worth, -balance(shop, 'owner') + profit(shop, all).net);
  }
});

test('5,000 random actions cannot break the books', () => {
  const records = sampleRecords(SHOPS['depot-48']);
  const shop = rebuild(records);
  // Depot 48 gives no money back. Here it does, so refunds are tried too.
  const refunds = { id: 'x', at: Date.now(), by: 'thida', ...rules.settings(shop, 'thida', { refunds: 'money' }) };
  records.push(refunds);
  apply(shop, refunds);
  const variants = Object.keys(shop.variants);
  let seed = 7;
  const upTo = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const pick = (list) => list[upTo(list.length)];
  const one = () => ({ variant: pick(variants), qty: 1 + upTo(3), off: upTo(3) ? null : { kind: 'amount', value: upTo(9000) } });
  const pay = () => [{ way: 'kbz', amount: upTo(9000) }, { way: 'cash', given: 500000 }];
  const actions = [
    () => rules.sale(shop, 'thida', { lines: [one(), one()], payments: pay(), sellAnyway: !upTo(4), customer: 'c1' }),
    () => {
      const sale = pick([...shop.sales.values()]);
      const lines = [{ index: 0, qty: 1 + upTo(2), damaged: !upTo(3) }];
      const back = { sale: sale.id, lines };
      return rules.sale(shop, 'thida', { lines: upTo(2) ? [one()] : [], back, payments: upTo(2) ? pay() : [{ way: 'cash' }] });
    },
    () => rules.aside(shop, 'thida', { customer: 'c2', lines: [one()], payments: [{ way: 'cash', amount: 1000 }] }),
    () => rules.asideCollect(shop, 'thida', { aside: pick(Object.keys(shop.asides)), payments: pay().slice(1) }),
    () => rules.asideCancel(shop, 'thida', { aside: pick(Object.keys(shop.asides)), fee: upTo(800) }),
    () => {
      const variant = pick(variants);
      const lastCount = shop.lastCount[`shop ${variant}`];
      return rules.count(shop, 'thida', { place: 'shop', lines: [{ variant, expected: upTo(6), counted: upTo(6), lastCount }] });
    },
    () => rules.damage(shop, 'thida', { variant: pick(variants), place: 'store', qty: 1, note: 'Torn' }),
    () => rules.move(shop, 'thida', { lines: [{ variant: pick(variants), qty: 1 }], from: 'store', to: 'shop' }),
    () => rules.order(shop, 'thida', { supplier: 'inle', lines: [{ variant: pick(variants), qty: 5, cost: upTo(9000) }] }),
    () => rules.receive(shop, 'thida', { order: pick(Object.keys(shop.orders)), lines: [{ index: 0, qty: 1 + upTo(5) }], place: 'store', freight: upTo(3000) }),
    () => rules.sendBack(shop, 'thida', { order: pick(Object.keys(shop.orders)), index: 0, place: pick(['bad', 'store']), qty: 1, credit: upTo(5000) }),
    () => rules.paySupplier(shop, 'thida', { order: pick(Object.keys(shop.orders)), amount: 1 + upTo(20000), from: 'bank' }),
    () => rules.close(shop, 'thida', { day: openDay(shop)?.id, counted: upTo(900000), note: 'x' }),
    () => rules.open(shop),
    () => rules.part(shop, 'thida', { cart: { bill: `b${upTo(60)}`, lines: [one()] }, way: 'kbz', amount: 1 + upTo(9000) }),
    () => {
      const bill = `b${upTo(60)}`;
      return rules.partBack(shop, 'thida', { bill, part: pick(rules.partsOf(shop, bill))?.part });
    },
    () => rules.sale(shop, 'thida', { bill: `b${upTo(60)}`, lines: [one(), one()], payments: [{ way: 'cash', given: 500000 }] }),
    () => rules.payTax(shop, 'thida', { amount: 1 + upTo(3000), from: 'bank' }),
    () => rules.expense(shop, 'thida', { kind: 'packing', amount: 1 + upTo(3000), from: pick(['cash', 'wave', 'bank']) }),
    () => rules.transfer(shop, 'thida', { from: 'kbz', to: 'bank', amount: 1 + upTo(3000), fee: upTo(200) }),
  ];
  let done = 0;
  for (let i = 0; i < 5000; i += 1) {
    let record;
    try {
      record = pick(actions)();
    } catch (error) {
      if (error instanceof rules.NotAllowed) continue;
      throw error;
    }
    const whole = { id: `x${i}`, at: Date.now(), by: 'thida', ...record };
    // What the rules allow must also pass the check before saving, or a real sale would be refused.
    rehearse(shop, whole);
    apply(shop, whole);
    records.push(whole);
    done += 1;
    if (done % 50 === 0) mustBeTrue(shop);
  }
  mustBeTrue(shop);
  assert.ok(done > 1500, `only ${done} actions went through`);
  // And all of it can be saved to a file and opened again.
  assert.deepEqual(rebuild(fromBackup(toBackup(records))).balances, shop.balances);
});

test('a backup comes back exactly, and a broken one is refused', () => {
  const records = sampleRecords(SHOPS['hnin-lane']);
  const text = toBackup(records);
  assert.deepEqual(rebuild(fromBackup(text)).balances, rebuild(records).balances);
  assert.throws(() => fromBackup('hello'), /not a backup/);
  assert.throws(() => fromBackup('{"app":"zx-pos","version":2,"records":[]}'), /newer/);
  const broken = structuredClone(records);
  broken.find((r) => r.type === 'sale').entries[0].amount += 1;
  assert.throws(() => fromBackup(toBackup(broken)), /damaged/);

  const change = (work) => {
    const copy = structuredClone(records);
    work(copy);
    return () => fromBackup(toBackup(copy));
  };
  const nobody = (list) => list.filter((r) => r.type === 'staff').forEach((r) => (r.data.active = false));
  assert.throws(change(nobody), /damaged/, 'a shop where nobody can sign in');
  assert.throws(change((list) => list.push(list[9])), /damaged/, 'the same record twice');
  assert.throws(change((list) => (list[9].type = 'magic')), /damaged/, 'a record nobody knows');
});

test('barcodes follow Code 128', () => {
  // Worked out by hand: 104 + 48x1 + 42x2 + 42x3 + 17x4 + 18x5 + 19x6 + 35x7 = 879, and 879 % 103 = 55.
  const widths = barcodeWidths('PJJ123C');
  assert.equal(widths.slice(0, 6), '211214');
  assert.equal(widths.slice(-13, -7), '311321');
  assert.equal(widths.slice(-7), '2331112');
  assert.throws(() => barcodeWidths('မြန်မာ'), /plain letters/);
});

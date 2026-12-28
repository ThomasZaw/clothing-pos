import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discountOn, format, likelyCash, partOf, plainDigits, priceLines, settle, share, sum, typedMoney } from '../engine/money.js';

test('the example in PLAN.md is right', () => {
  const lines = [{ price: 38000, qty: 2 }, { price: 15000, qty: 1 }];
  const priced = priceLines(lines, { kind: 'percent', value: 10 });
  assert.deepEqual(priced.lines.map((l) => l.total), [68400, 13500]);
  assert.equal(priced.total, 81900);
  assert.equal(partOf(68400, 2, 0, 1), 34200);
});

test('shared discounts always add up', () => {
  for (const amount of [0, 1, 7, 100, 9999]) {
    for (const weights of [[1], [1, 1, 1], [5, 3, 9], [0, 7], [33333, 33333, 33334]]) {
      if (amount > sum(weights)) continue;
      assert.equal(sum(share(amount, weights)), amount);
    }
  }
  assert.deepEqual(share(10, [0, 0]), [0, 0]);
});

test('pieces returned one by one give back exactly the line', () => {
  for (const [total, qty] of [[100, 3], [81900, 7], [1, 4]]) {
    const parts = Array.from({ length: qty }, (_, before) => partOf(total, qty, before, 1));
    assert.equal(sum(parts), total);
  }
});

test('discounts round down and never pass the price', () => {
  assert.equal(discountOn(999, { kind: 'percent', value: 10 }), 99);
  assert.equal(discountOn(500, { kind: 'amount', value: 900 }), 500);
  assert.equal(discountOn(500, null), 0);
});

test('cash, wallet and mixed payments', () => {
  assert.deepEqual(settle(23142, [{ way: 'cash', given: 25000 }], 50), {
    ok: true, cash: 23100, rounding: 42, change: 1900,
  });
  assert.equal(settle(23142, [{ way: 'kbz', amount: 23142 }], 50).rounding, 0);
  assert.equal(settle(20000, [{ way: 'kbz', amount: 15000 }, { way: 'cash', given: 5000 }], 50).change, 0);
  assert.equal(settle(20000, [{ way: 'kbz', amount: 15000 }], 50).left, 5000);
  assert.equal(settle(20000, [{ way: 'kbz', amount: 21000 }], 50).over, 1000);
});

test('numbers are easy to read', () => {
  assert.equal(format(12500000), '12,500,000');
  assert.equal(format(-950), '-950');
  assert.deepEqual(likelyCash(81900), [82000, 85000, 90000]);
});

test('money is read the way people type it', () => {
  const typed = { '45,600': 45600, '45600.00': 45600, '45,600.5': 45600, '45.600': 45600, '1.250.000': 1250000, '၄၅၆၀၀': 45600, '1၅000': 15000, '': 0, '0.50': 0 };
  for (const [text, amount] of Object.entries(typed)) assert.equal(typedMoney(text), amount, text);
  assert.equal(plainDigits('၀၉ ၇၇၀ 001'), '09770001');
});

import { apply, emptyShop, variantId } from '../engine/state.js';
import * as rules from '../engine/rules.js';

export const SHIRT = variantId('shirt', 'sand', 'M');
export const SCARF = variantId('scarf', 'pink', 'One size');

// A small shop: five shirts and four scarves on the floor, two shirts in the storeroom, day open.
export function smallShop(settings = {}) {
  const shop = emptyShop();
  let n = 0;
  const run = (rule, input = {}, by = 'boss', id = `r${(n += 1)}`) => {
    apply(shop, { id, at: Date.now(), by, ...rule(shop, by, input) });
    return id;
  };

  run(rules.settings, {
    name: 'Test shop', letters: 'T', tax: 0, cashStep: 50, ways: ['cash', 'kbz'],
    discountLimit: 10, exchangeDays: 7, lowAt: 2, levels: [{ name: 'Linen', from: 500000, percent: 5 }],
    ...settings,
  });
  run(rules.staff, { id: 'boss', name: 'Boss', role: 'owner', pin: '1111', active: true });
  run(rules.staff, { id: 'manager', name: 'Manager', role: 'manager', pin: '2222', active: true });
  run(rules.staff, { id: 'cashier', name: 'Cashier', role: 'cashier', pin: '3333', active: true });
  const item = (id, colour, size, price, code) => ({
    id, name: id, group: 'Tops', price, salePrice: 0, active: true,
    variants: [{ id: variantId(id, colour, size), colour, size, code, active: true }],
  });
  run(rules.product, item('shirt', 'sand', 'M', 38000, '2001'));
  run(rules.product, item('scarf', 'pink', 'One size', 15000, '2002'));
  run(rules.customer, { id: 'c1', name: 'May', phone: '09770001001' });
  run(rules.supplier, { id: 's1', name: 'Workshop' });
  run(rules.start, {
    stock: [
      { variant: SHIRT, place: 'shop', qty: 5, cost: 21000 },
      { variant: SHIRT, place: 'store', qty: 2, cost: 21000 },
      { variant: SCARF, place: 'shop', qty: 4, cost: 6000 },
    ],
    money: { cash: 100000, bank: 1000000 },
  });
  run(rules.open);
  return { shop, run };
}

export const cash = (given) => [{ way: 'cash', given }];
export const line = (variant, qty = 1, off) => ({ variant, qty, off });

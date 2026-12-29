import { apply, emptyShop, variantId } from '../engine/state.js';
import * as rules from '../engine/rules.js';
import { COLOURS, photoOf } from './garments.js';

export const sizesOf = (text) => [...new Set(text.split(',').map((s) => s.trim()).filter(Boolean))];

// Every colour in every size, each with its own barcode. The photo comes from the sample garments.
export function variantsOf(shop, { id, garment, colours, sizes }) {
  const names = sizesOf(sizes);
  const start = Object.values(shop.variants).reduce((top, v) => Math.max(top, Number(v.code) || 0), 2100000);
  return colours.flatMap((colour, c) => names.map((size, s) => ({
    id: variantId(id, colour, size), colour, size, active: true, photo: photoOf(garment, colour),
    colourName: COLOURS[colour][0], hex: COLOURS[colour][1], code: String(start + 1 + c * names.length + s),
  })));
}

// Two letters for the receipt numbers: "Kyi Lin Store" becomes KL. A name in Burmese gets NO.
export function lettersOf(name) {
  const [first = '', second = ''] = name.replace(/[^a-z ]/gi, '').trim().toUpperCase().split(/\s+/);
  return (second ? first[0] + second[0] : first.slice(0, 2)) || 'NO';
}

// A row that nobody wrote in. Everything else is an item, and an item without a name must not get lost.
const isEmptyRow = ({ name, group, colours, price, cost, pieces }) =>
  !name.trim() && !group.trim() && !colours.length && !price && cost === null && !Object.values(pieces).some(Boolean);
export const needsName = (item) => !isEmptyRow(item);

// Makes the first records of a real shop, through the same rules as everything else. Nothing in it is invented.
export function newShop({ owner, pin, items, money, ...answers }, now = Date.now()) {
  const shop = emptyShop();
  const records = [];
  const run = (rule, input) => {
    const record = { id: crypto.randomUUID(), at: now, by: 'owner', ...rule(shop, 'owner', input) };
    records.push(record);
    apply(shop, record);
  };
  const { name, phone, address, look, tax, cashStep, ways, refunds, exchangeDays } = answers;
  run(rules.staff, { id: 'owner', name: owner, role: 'owner', pin, active: true });
  run(rules.settings, {
    name, phone, address, look, tax, cashStep, ways, refunds, exchangeDays,
    letters: lettersOf(name), thanks: 'Thank you. Please come again.', discountLimit: 10, lowAt: 2, levels: [],
  });

  const stock = [];
  for (const item of items.filter(needsName)) {
    if (!item.name.trim()) throw new rules.NotAllowed('Give every item a name, or take it off.');
    const id = crypto.randomUUID().slice(0, 8);
    if (!item.colours.length) throw new rules.NotAllowed(`Choose at least one colour for ${item.name}.`);
    const variants = variantsOf(shop, { ...item, id });
    run(rules.product, { id, name: item.name.trim(), group: item.group.trim() || 'Clothes', price: item.price, salePrice: 0, active: true, variants });
    for (const { id: variant, colour, size } of variants) {
      const qty = item.pieces[`${colour} ${size}`] ?? 0;
      if (!qty) continue;
      if (item.cost === null) throw new rules.NotAllowed(`Enter what one ${item.name} cost you. Write 0 if it was free.`);
      stock.push({ variant, place: 'shop', qty, cost: item.cost });
    }
  }
  // Money typed for a wallet that was switched off again does not count.
  const pockets = rules.spendingPockets(shop);
  run(rules.start, { stock, money: Object.fromEntries(Object.entries(money).filter(([way, amount]) => amount && pockets.includes(way))) });
  run(rules.open);
  return records;
}

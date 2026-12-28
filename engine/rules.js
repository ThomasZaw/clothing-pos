import { entries, EXPENSES, POCKETS } from './ledger.js';
import { isMoney, partOf, priceLines, percentOf, roundDown, settle, sum } from './money.js';
import { balance, openDay, priceOf, stockOf } from './state.js';
import { openBook } from './stockbook.js';

// Every rule of the shop is here. Each function checks one action and returns the record to save.
// If something is not allowed, it stops with a message that staff can understand.

export class NotAllowed extends Error {
  constructor(message, code = 'stop') {
    super(message);
    this.code = code;
  }
}
const stop = (message, code) => {
  throw new NotAllowed(message, code);
};
const onlyOnce = (lines) =>
  new Set(lines.map((l) => l.index)).size === lines.length || stop('The same line is there twice.');
const isPieces = (n) => Number.isSafeInteger(n) && n > 0;
const DAY = 24 * 60 * 60 * 1000;

// ---------- Who can do what ----------

const LEVEL = { cashier: 1, manager: 2, owner: 3 };
const NEEDS = {
  bigDiscount: 'manager',
  refund: 'manager',
  oversell: 'manager',
  stock: 'manager',
  buy: 'manager',
  reports: 'manager',
  expense: 'manager',
  money: 'owner',
  setup: 'owner',
};

export function can(shop, staffId, action) {
  const person = shop.staff[staffId];
  return Boolean(person?.active) && LEVEL[person.role] >= LEVEL[NEEDS[action]];
}

function mustBe(shop, by, action, approvedBy) {
  if (can(shop, by, action) || can(shop, approvedBy, action)) return;
  stop(`A ${NEEDS[action]} needs to approve this.`, 'approval');
}

const mustBeOpen = (shop) => openDay(shop) ?? stop('Open the day first.', 'closed');

// ---------- Selling ----------

export function memberLevel(shop, customerId) {
  if (!shop.customers[customerId]) return null;
  const spent = spentBy(shop, customerId);
  return (shop.settings.levels ?? []).filter((level) => spent >= level.from).at(-1) ?? null;
}

export function spentBy(shop, customerId) {
  const sales = [...shop.sales.values()].filter((sale) => sale.customer === customerId);
  return sum(sales, (sale) => sale.total - (sale.back?.credit ?? 0));
}

// The price of a cart, used by the screen and by the rule below, so they can never disagree.
export function priceCart(shop, cart) {
  const lines = cart.lines.map(({ variant, qty, off, price }) => {
    const product = shop.products[shop.variants[variant]?.product];
    if (!product) stop('This item is no longer in the shop.');
    // Only a set-aside keeps its old price. Everything else sells at the price of today.
    return { variant, qty, off, price: cart.aside ? price : priceOf(product) };
  });
  const member = memberLevel(shop, cart.customer);
  const byHand = priceLines(lines, cart.off);
  const asMember = priceLines(lines, member && { kind: 'percent', value: member.percent });
  // The better discount wins. They are never added together.
  const best = asMember.total < byHand.total ? { ...asMember, member } : byHand;
  const tax = Math.round((best.total * shop.settings.tax) / (100 + shop.settings.tax));
  return { ...best, tax };
}

const isBigDiscount = (shop, priced) => {
  const limit = Math.max(shop.settings.discountLimit, priced.member?.percent ?? 0);
  return priced.lines.some((l) => l.gross - l.total > percentOf(l.gross, limit) + 1);
};

export function returnValue(sale, lines) {
  onlyOnce(lines);
  return lines.map(({ index, qty }) => {
    const line = sale.lines[index];
    if (!line) stop('Choose a piece from this receipt.');
    if (!isPieces(qty) || qty > line.qty - line.gone) stop('That is more than the customer bought.');
    const part = (amount) => partOf(amount, line.qty, line.gone, qty);
    return { index, qty, variant: line.variant, total: part(line.total), tax: part(line.tax), cost: part(line.cost) };
  });
}

// One record can sell, take back, or do both at once (an exchange).
export function sale(shop, by, cart) {
  mustBeOpen(shop);
  const { settings } = shop;
  const book = openBook(shop);
  const back = cart.back && takeBack(shop, by, cart, book);
  if (!cart.lines.length && !back) stop('Add something to sell first.');

  const priced = priceCart(shop, cart);
  if (cart.lines.some((l) => !isPieces(l.qty))) stop('Check the number of pieces.');
  if (cart.lines.some((l) => l.off && !isGoodDiscount(l.off))) stop('Check the discount.');
  if (cart.off && !isGoodDiscount(cart.off)) stop('Check the discount.');
  if (!cart.aside && isBigDiscount(shop, priced)) mustBe(shop, by, 'bigDiscount', cart.approvedBy);

  let found = 0;
  const lines = priced.lines.map((line) => {
    if (!cart.aside) found += findMissing(shop, by, cart, book, line);
    return { ...line, cost: takeFrom(book, line, cart.aside) };
  });
  const taxes = shareTax(priced.tax, lines);
  lines.forEach((line, i) => (line.tax = taxes[i]));

  const deposit = cart.aside ? shop.asides[cart.aside].paid : 0;
  const due = priced.total - (back?.credit ?? 0) - deposit;
  if (due < 0 && back) mustBe(shop, by, 'refund', cart.approvedBy);
  const paid = due >= 0 ? takeMoney(shop, due, cart.payments) : giveMoney(shop, -due, cart.payments);

  const cost = sum(lines, (l) => l.cost);
  const data = {
    no: receiptNumber(shop),
    customer: cart.customer ?? null,
    note: cart.note ?? '',
    lines: lines.map(({ gross, net, ...line }) => line),
    total: priced.total,
    tax: priced.tax,
    level: priced.member?.name ?? null,
    due,
    ...paid.data,
    ...(back && { back: { sale: cart.back.sale, lines: back.lines, credit: back.credit, reason: cart.back.reason } }),
    ...(cart.aside && { aside: cart.aside }),
    ...(cart.approvedBy && { approvedBy: cart.approvedBy }),
  };
  return {
    type: 'sale',
    data,
    moves: book.moves,
    entries: entries(
      add(paid.amounts, {
        deposits: deposit,
        sales: -(priced.total - priced.tax),
        tax: (back?.tax ?? 0) - priced.tax,
        returns: back ? back.credit - back.tax : 0,
        cost: cost - (back?.cost ?? 0),
        loss: (back?.lost ?? 0) - found,
        stock: sum(book.moves, (m) => m.value),
      }),
    ),
  };
}

const isGoodDiscount = ({ kind, value }) => isMoney(value) && (kind === 'amount' || value <= 100);
const add = (a, b) => {
  const total = { ...a };
  for (const [key, amount] of Object.entries(b)) total[key] = (total[key] ?? 0) + amount;
  return total;
};
const shareTax = (tax, lines) => {
  const total = sum(lines, (l) => l.total);
  let upTo = 0;
  let given = 0;
  // Counting up from the first line keeps the parts equal to the whole.
  return lines.map((line) => {
    upTo += line.total;
    const part = (total ? Math.round((tax * upTo) / total) : 0) - given;
    given += part;
    return part;
  });
};
const receiptNumber = (shop) =>
  `${shop.settings.letters}-${String(shop.sales.size + 1).padStart(5, '0')}`;

function takeBack(shop, by, cart, book) {
  const old = shop.sales.get(cart.back.sale) ?? stop('I cannot find that receipt.');
  const chosen = cart.back.lines.filter((l) => l.qty > 0);
  const lines = returnValue(old, chosen);
  if (!lines.length) stop('Choose what is coming back.');
  const isLate = Date.now() - old.at > shop.settings.exchangeDays * DAY;
  if (!cart.lines.length || isLate) mustBe(shop, by, 'refund', cart.approvedBy);

  let lost = 0;
  lines.forEach((line, i) => {
    line.damaged = Boolean(chosen[i].damaged);
    if (line.damaged) lost += line.cost;
    book.put(line.variant, line.damaged ? 'bad' : 'shop', line.qty, line.damaged ? 0 : line.cost);
  });
  const total = (key) => sum(lines, (l) => l[key]);
  return { lines, credit: total('total'), tax: total('tax'), cost: total('cost'), lost };
}

const nameOf = (shop, id) => {
  const { product, colourName, size } = shop.variants[id];
  return `${shop.products[product].name}, ${colourName}, ${size}`;
};

// The shirt is in our hand but the system says zero. A manager agrees, I correct the count, then sell it.
function findMissing(shop, by, cart, book, { variant, qty }) {
  const missing = qty - book.left(variant, 'shop') - book.left(variant, 'store');
  if (missing <= 0) return 0;
  if (!cart.sellAnyway) stop(`The system shows ${qty - missing} left of ${nameOf(shop, variant)}.`, 'oversell');
  mustBe(shop, by, 'oversell', cart.approvedBy);
  const value = missing * (shop.lastCost[variant] ?? 0);
  book.put(variant, 'shop', missing, value);
  return value;
}

function takeFrom(book, { variant, qty }, aside) {
  if (aside) return book.take(variant, 'aside', qty);
  const fromFloor = Math.min(qty, book.left(variant, 'shop'));
  const floor = fromFloor ? book.take(variant, 'shop', fromFloor) : 0;
  return floor + (qty > fromFloor ? book.take(variant, 'store', qty - fromFloor) : 0);
}

function takeMoney(shop, due, payments = []) {
  const { cashStep, ways } = shop.settings;
  if (payments.filter((p) => p.way === 'cash').length > 1) stop('Enter the cash once.');
  for (const pay of payments) {
    if (!ways.includes(pay.way)) stop('This shop does not take that payment.');
    if (!isMoney(pay.way === 'cash' ? pay.given : pay.amount)) stop('Check the amount.');
  }
  const result = settle(due, payments, cashStep);
  if (!result.ok) stop(result.over ? 'That is more than the price.' : 'The payment is not complete yet.', 'money');
  const amounts = { rounding: result.rounding };
  const used = payments.map((pay) => ({ ...pay, amount: pay.way === 'cash' ? result.cash : pay.amount }));
  for (const { way, amount } of used) amounts[way] = (amounts[way] ?? 0) + amount;
  return { amounts, data: { payments: used, rounding: result.rounding, change: result.change } };
}

function giveMoney(shop, amount, payments = []) {
  const way = payments[0]?.way ?? 'cash';
  if (!shop.settings.ways.includes(way)) stop('This shop does not use that payment.');
  const given = way === 'cash' ? roundDown(amount, shop.settings.cashStep) : amount;
  if (given > balance(shop, way)) stop('There is not enough money there to give back.', 'money');
  return {
    amounts: { [way]: -given, rounding: given - amount },
    data: { payments: [{ way, amount: -given, ref: payments[0]?.ref }], rounding: given - amount, change: 0 },
  };
}

// ---------- Setting aside ----------

export function aside(shop, by, { customer, lines, off, payments, collectBy, approvedBy }) {
  mustBeOpen(shop);
  if (!shop.customers[customer]) stop('Choose the customer first, so we know who to call.');
  const priced = priceCart(shop, { customer, lines, off });
  if (isBigDiscount(shop, priced)) mustBe(shop, by, 'bigDiscount', approvedBy);
  const book = openBook(shop);
  for (const { variant, qty } of priced.lines) {
    const onFloor = Math.min(qty, book.left(variant, 'shop'));
    if (qty - onFloor > book.left(variant, 'store')) stop(`We do not have ${qty} of ${nameOf(shop, variant)}.`);
    if (onFloor) book.shift(variant, 'shop', 'aside', onFloor);
    if (qty > onFloor) book.shift(variant, 'store', 'aside', qty - onFloor);
  }
  const amount = sum(payments, (p) => p.amount);
  if (amount <= 0 || amount >= priced.total) stop('The first payment must be less than the full price.');
  const { amounts } = takeDeposit(shop, amount, payments);
  // I keep the discounts as they are today. The customer was promised this price.
  const kept = priced.lines.map((l) => ({ variant: l.variant, qty: l.qty, price: l.price, off: l.off }));
  const promise = priced.member ? { kind: 'percent', value: priced.member.percent } : off;
  return {
    type: 'aside',
    data: { customer, lines: kept, off: promise ?? null, total: priced.total, paid: amount, collectBy, ...(approvedBy && { approvedBy }) },
    moves: book.moves,
    entries: entries({ ...amounts, deposits: -amount }),
  };
}

function takeDeposit(shop, amount, payments) {
  if (payments.some((p) => !shop.settings.ways.includes(p.way) || !isMoney(p.amount))) stop('Check the payment.');
  const amounts = {};
  for (const { way, amount: part } of payments) amounts[way] = (amounts[way] ?? 0) + part;
  return { amounts };
}

const waiting = (shop, id) => {
  const item = shop.asides[id];
  return item?.status === 'waiting' ? item : stop('This one is already finished.');
};

export function asidePay(shop, by, { aside: id, payments }) {
  mustBeOpen(shop);
  const item = waiting(shop, id);
  const amount = sum(payments, (p) => p.amount);
  if (amount <= 0 || item.paid + amount > item.total) stop('Check the amount.');
  const { amounts } = takeDeposit(shop, amount, payments);
  return { type: 'asidePay', data: { aside: id, amount }, entries: entries({ ...amounts, deposits: -amount }) };
}

export function asideCollect(shop, by, { aside: id, payments }) {
  const { customer, lines, off } = waiting(shop, id);
  return sale(shop, by, { customer, lines, off, payments, aside: id });
}

export function asideCancel(shop, by, { aside: id, fee = 0, way = 'cash', approvedBy }) {
  mustBeOpen(shop);
  mustBe(shop, by, 'refund', approvedBy);
  const item = waiting(shop, id);
  if (!isMoney(fee) || fee > item.paid) stop('The fee cannot be more than the customer paid.');
  const refund = item.paid - fee;
  if (!shop.settings.ways.includes(way)) stop('This shop does not use that payment.');
  if (refund > balance(shop, way)) stop('There is not enough money there to give back.', 'money');
  const book = openBook(shop);
  for (const { variant, qty } of item.lines) book.shift(variant, 'aside', 'shop', qty);
  return {
    type: 'asideCancel',
    data: { aside: id, fee, refund, way },
    moves: book.moves,
    entries: entries({ deposits: item.paid, [way]: -refund, fees: -fee }),
  };
}

// ---------- Stock ----------

const placeOk = (place) => ['shop', 'store'].includes(place) || stop('Choose the shop floor or the storeroom.');

export function move(shop, by, { lines, from, to }) {
  placeOk(from);
  placeOk(to);
  if (from === to || !lines.length) stop('Choose where the pieces go.');
  const book = openBook(shop);
  for (const { variant, qty } of lines) {
    if (!isPieces(qty) || book.left(variant, from) < qty) stop('There are not that many pieces there.');
    book.shift(variant, from, to, qty);
  }
  return { type: 'move', data: { from, to, lines }, moves: book.moves };
}

// expected is what the system said at the moment of counting. Sales made after that stay correct.
export function count(shop, by, { place, lines, note = '' }) {
  mustBe(shop, by, 'stock');
  placeOk(place);
  if (!lines.length) stop('Count something first.');
  const book = openBook(shop);
  for (const { variant, expected, counted } of lines) {
    if (!Number.isSafeInteger(counted) || counted < 0) stop('A count cannot be below zero.');
    const change = counted - expected;
    if (change > 0) book.put(variant, place, change, change * averageCost(shop, variant));
    if (change < 0) book.take(variant, place, Math.min(-change, book.left(variant, place)));
  }
  const value = sum(book.moves, (m) => m.value);
  return {
    type: 'count',
    data: { place, lines, note, value },
    moves: book.moves,
    entries: entries({ stock: value, loss: -value }),
  };
}

export function averageCost(shop, variant) {
  const { all, value } = stockOf(shop, variant);
  return all ? Math.round(value / all) : (shop.lastCost[variant] ?? 0);
}

export function damage(shop, by, { variant, place, qty, note }) {
  mustBe(shop, by, 'stock');
  placeOk(place);
  if (!isPieces(qty) || stockOf(shop, variant)[place] < qty) stop('There are not that many pieces there.');
  if (!note?.trim()) stop('Write what happened.');
  const book = openBook(shop);
  const cost = book.take(variant, place, qty);
  book.put(variant, 'bad', qty, 0);
  return { type: 'damage', data: { note }, moves: book.moves, entries: entries({ stock: -cost, loss: cost }) };
}

// ---------- Buying ----------

export function order(shop, by, { supplier, lines, note = '' }) {
  mustBe(shop, by, 'buy');
  if (!shop.suppliers[supplier]) stop('Choose the supplier.');
  if (!lines.length) stop('Add something to order.');
  if (lines.some((l) => !shop.variants[l.variant] || !isPieces(l.qty) || !isMoney(l.cost))) {
    stop('Check the pieces and the cost.');
  }
  return { type: 'order', data: { supplier, lines, note } };
}

// Transport is part of what the clothes cost us, so I share it over the pieces.
export function receive(shop, by, { order: id, lines, place, freight = 0, freightFrom = 'cash', last = false }) {
  mustBe(shop, by, 'buy');
  placeOk(place);
  const from = shop.orders[id];
  if (!from?.open) stop('This order is already finished.');
  const arrived = lines.filter((l) => l.qty > 0);
  if (!arrived.length) stop('Enter what arrived.');
  onlyOnce(arrived);
  mustHave(shop, freightFrom, freight);
  if (!isMoney(freight)) stop('Check the transport money.');

  const costs = arrived.map(({ index, qty }) => {
    const line = from.lines[index];
    if (!line) stop('Choose a line from this order.');
    if (!isPieces(qty) || qty > line.qty - line.got) stop('That is more than we ordered.');
    return line.cost * qty;
  });
  const goods = sum(costs);
  const book = openBook(shop);
  let carried = 0;
  const got = arrived.map(({ index, qty }, i) => {
    const upTo = sum(costs.slice(0, i + 1));
    const extra = (goods ? Math.round((freight * upTo) / goods) : 0) - carried;
    carried += extra;
    book.put(from.lines[index].variant, place, qty, costs[i] + extra);
    return { index, qty, value: costs[i] + extra };
  });
  return {
    type: 'receive',
    data: { order: id, lines: got, goods, freight, place, last },
    moves: book.moves,
    entries: entries({ stock: goods + carried, suppliers: -goods, [freightFrom]: -carried }),
  };
}

export function sendBack(shop, by, { order: id, variant, place, qty, credit, note = '' }) {
  mustBe(shop, by, 'buy');
  const from = shop.orders[id] ?? stop('Choose the order.');
  if (!isPieces(qty) || stockOf(shop, variant)[place] < qty) stop('There are not that many pieces there.');
  if (!isMoney(credit) || credit > from.owed) stop('The credit cannot be more than we owe.');
  const book = openBook(shop);
  const cost = place === 'bad' ? 0 : book.take(variant, place, qty);
  if (place === 'bad') book.put(variant, 'bad', -qty, 0);
  return {
    type: 'sendBack',
    data: { order: id, credit, note },
    moves: book.moves,
    entries: entries({ suppliers: credit, stock: -cost, loss: cost - credit }),
  };
}

export function paySupplier(shop, by, { order: id, amount, from, ref = '' }) {
  mustBe(shop, by, 'buy');
  const { owed } = shop.orders[id] ?? stop('Choose the order.');
  if (!isMoney(amount) || !amount || amount > owed) stop('Check the amount.');
  mustHave(shop, from, amount);
  return {
    type: 'paySupplier',
    data: { order: id, amount, from, ref },
    entries: entries({ suppliers: amount, [from]: -amount }),
  };
}

// ---------- Money ----------

const isPocket = (pocket) => POCKETS.includes(pocket) || stop('Choose where the money is.');
function mustHave(shop, pocket, amount) {
  isPocket(pocket);
  if (balance(shop, pocket) < amount) stop('There is not enough money there.', 'money');
}

// The first record of a real shop: what it already has and already owes.
export function start(shop, by, { stock, money }) {
  mustBe(shop, by, 'setup');
  if (shop.journal.length) stop('The shop already has records.');
  const book = openBook(shop);
  for (const { variant, place, qty, cost } of stock) {
    if (!isPieces(qty) || !isMoney(cost)) stop('Check the pieces and the cost.');
    book.put(variant, place, qty, qty * cost);
  }
  const value = sum(book.moves, (m) => m.value);
  Object.keys(money).forEach(isPocket);
  if (!Object.values(money).every(isMoney)) stop('Check the money.');
  return {
    type: 'start',
    data: { stock },
    moves: book.moves,
    entries: entries({ ...money, stock: value, owner: -(value + sum(Object.values(money))) }),
  };
}

export function open(shop) {
  if (openDay(shop)) stop('The day is already open.');
  return { type: 'open', data: { startCash: balance(shop, 'cash') } };
}

export function close(shop, by, { counted, notes, note = '', toBank = 0 }) {
  mustBeOpen(shop);
  if (!isMoney(counted)) stop('Count the cash first.');
  const expected = balance(shop, 'cash');
  const difference = counted - expected;
  if (difference && !note.trim()) stop('The cash is different. Write what may have happened.', 'note');
  if (!isMoney(toBank) || toBank > counted) stop('You cannot take more than you counted.');
  return {
    type: 'close',
    data: { expected, counted, difference, notes, note, toBank },
    entries: entries({ cash: difference - toBank, bank: toBank, difference: -difference }),
  };
}

export function expense(shop, by, { kind, amount, from, note = '' }) {
  mustBe(shop, by, 'expense');
  if (!EXPENSES.includes(kind)) stop('Choose what it was for.');
  if (!isMoney(amount) || !amount) stop('Enter the amount.');
  mustHave(shop, from, amount);
  return { type: 'expense', data: { kind, from, note }, entries: entries({ [kind]: amount, [from]: -amount }) };
}

export function transfer(shop, by, { from, to, amount, fee = 0, note = '' }) {
  mustBe(shop, by, 'money');
  if (!isMoney(amount) || !amount || !isMoney(fee)) stop('Enter the amount.');
  if (from === to) stop('Choose two different places.');
  if (from !== 'owner') mustHave(shop, from, amount + fee);
  if (to !== 'owner') isPocket(to);
  return {
    type: 'transfer',
    data: { from, to, amount, note },
    entries: entries({ [from]: -amount - fee, [to]: amount, bankfees: fee }),
  };
}

// Checks a wallet or bank against its own app, and writes down any difference.
export function checkPocket(shop, by, { pocket, counted, note = '' }) {
  mustBe(shop, by, 'money');
  isPocket(pocket);
  if (!isMoney(counted)) stop('Enter what the app shows.');
  const difference = counted - balance(shop, pocket);
  if (difference && !note.trim()) stop('It is different. Write what may have happened.', 'note');
  return {
    type: 'checkPocket',
    data: { pocket, counted, note },
    entries: entries({ [pocket]: difference, difference: -difference }),
  };
}

// ---------- Lists ----------

export function product(shop, by, item) {
  mustBe(shop, by, 'setup', item.approvedBy);
  if (!item.name?.trim()) stop('Give it a name.');
  if (!isMoney(item.price) || !item.price) stop('Enter the price.');
  if (item.salePrice && item.salePrice >= item.price) stop('The sale price must be lower than the price.');
  if (!item.variants.length) stop('Add at least one size.');
  const codes = item.variants.map((v) => v.code);
  const taken = Object.values(shop.variants).some((v) => v.product !== item.id && codes.includes(v.code));
  if (taken || new Set(codes).size < codes.length) stop('Two items cannot have the same barcode.');
  return { type: 'product', data: item };
}

export function customer(shop, by, item) {
  const phone = item.phone?.replace(/\D/g, '') ?? '';
  if (!item.name?.trim()) stop('Enter the name.');
  if (phone.length < 7) stop('Check the phone number.');
  const same = Object.values(shop.customers).find((c) => c.phone === phone && c.id !== item.id);
  if (same) stop(`${same.name} already has this number.`);
  return { type: 'customer', data: { ...item, name: item.name.trim(), phone } };
}

export function supplier(shop, by, item) {
  mustBe(shop, by, 'buy');
  if (!item.name?.trim()) stop('Enter the name.');
  return { type: 'supplier', data: item };
}

export function staff(shop, by, person) {
  // The very first person makes the shop, so there is nobody to ask yet.
  if (Object.keys(shop.staff).length) mustBe(shop, by, 'setup');
  if (!person.name?.trim()) stop('Enter the name.');
  if (!/^\d{4}$/.test(person.pin)) stop('The PIN needs 4 numbers.');
  const others = Object.values(shop.staff).filter((s) => s.id !== person.id && s.active);
  if (others.some((s) => s.pin === person.pin)) stop('Choose a different PIN.');
  const owners = [...others, person].filter((s) => s.role === 'owner' && s.active);
  if (!owners.length) stop('The shop needs at least one owner.');
  return { type: 'staff', data: person };
}

export function settings(shop, by, data) {
  if (Object.keys(shop.staff).length) mustBe(shop, by, 'setup');
  if ('tax' in data && !(data.tax >= 0 && data.tax <= 50)) stop('Tax must be between 0 and 50.');
  if ('name' in data && !data.name.trim()) stop('Give the shop a name.');
  if (data.ways && !data.ways.length) stop('Keep at least one payment type.');
  return { type: 'settings', data };
}

export const hold = (shop, by, cart) => ({ type: 'hold', data: cart });
export const unhold = (shop, by, { id }) => ({ type: 'unhold', data: { id } });
export const backup = () => ({ type: 'backup', data: {} });

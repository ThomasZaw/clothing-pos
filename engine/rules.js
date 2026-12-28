import { isBarcode } from './barcode.js';
import { entries, EXPENSES, POCKETS } from './ledger.js';
import { format, isMoney, partOf, percentOf, plainDigits, priceLines, roundDown, settle, share, sum } from './money.js';
import { balance, forSale, openDay, priceOf, ROLES, stockOf } from './state.js';
import { costOf, openBook } from './stockbook.js';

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
// shown is what the person saw on the screen. If another window changed it since, they must look again.
const sameAs = (shown, now, message) => shown === undefined || shown === now || stop(message, 'changed');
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
  drawer: 'manager',
  customers: 'manager',
  profit: 'owner',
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
  const reached = (shop.settings.levels ?? []).filter((level) => spent >= level.from);
  return reached.sort((a, b) => a.from - b.from).at(-1) ?? null;
}

// A return is taken off the person who bought it, whoever brings it back.
// Both sides use the price before the cash was rounded, so a full return leaves nothing behind.
export function spentBy(shop, customerId) {
  const isTheirs = (sale) => sale.customer === customerId;
  return sum([...shop.sales.values()], (sale) => {
    const bought = isTheirs(sale) ? sale.total : 0;
    return bought - (sale.back && isTheirs(shop.sales.get(sale.back.sale)) ? sum(sale.back.lines, (l) => l.total) : 0);
  });
}

// The price of a cart, used by the screen and by the rule below, so they can never disagree.
export function priceCart(shop, cart, isPromised = false) {
  const lines = cart.lines.map(({ variant, qty, off, price }) => {
    const product = shop.products[shop.variants[variant]?.product];
    if (!product) stop('This item is no longer in the shop.');
    // Only a set-aside keeps its old price. Everything else sells at the price of today.
    return { variant, qty, off, price: isPromised ? price : priceOf(product) };
  });
  // The price of a set-aside was agreed on the first day, so a new member level cannot change it.
  const member = isPromised ? null : memberLevel(shop, cart.customer);
  const byHand = priceLines(lines, cart.off);
  const asMember = priceLines(lines, member && { kind: 'percent', value: member.percent });
  // The better discount wins. They are never added together.
  const best = asMember.total < byHand.total ? { ...asMember, member } : byHand;
  const tax = Math.round((best.total * shop.settings.tax) / (100 + shop.settings.tax));
  return { ...best, tax };
}

// What the customer pays for this bill. Below zero means we give money back.
export function dueOf(shop, cart) {
  const back = cart.back ? returnValue(shop.sales.get(cart.back.sale), cart.back.lines) : [];
  return priceCart(shop, cart).total - sum(back, (l) => l.credit);
}

const isBigDiscount = (shop, priced) => {
  const limit = Math.max(shop.settings.discountLimit, priced.member?.percent ?? 0);
  const isOver = (gross, now) => gross - now > percentOf(gross, limit);
  return isOver(priced.gross, priced.total) || priced.lines.some((l) => isOver(l.gross, l.net));
};

export function returnValue(sale, lines) {
  onlyOnce(lines);
  return lines.map(({ index, qty }) => {
    const line = sale.lines[index];
    if (!line) stop('Choose a piece from this receipt.');
    if (!isPieces(qty) || qty > line.qty - line.gone) stop('That is more than the customer bought.');
    const part = (amount) => partOf(amount, line.qty, line.gone, qty);
    const [total, rounded] = [part(line.total), part(line.rounded ?? 0)];
    // credit is what the customer really paid for it, after the cash was rounded.
    return { index, qty, variant: line.variant, total, rounded, credit: total - rounded, tax: part(line.tax), cost: part(line.cost) };
  });
}

function checkCart(shop, { customer, lines, off }) {
  if (customer && !shop.customers[customer]) stop('Choose the customer again.');
  if (lines.some((l) => !isPieces(l.qty))) stop('Check the number of pieces.');
  if ([off, ...lines.map((l) => l.off)].some((o) => o && !isGoodDiscount(o))) stop('Check the discount.');
  const hidden = lines.find((l) => !forSale(shop, l.variant));
  if (hidden) stop(`${nameOf(shop, hidden.variant)} is not for sale now.`);
}

// One record can sell, take back, or do both at once (an exchange).
export function sale(shop, by, cart) {
  if (cart.aside) stop('Collect this from the set aside list.');
  checkCart(shop, cart);
  return finishSale(shop, by, cart);
}

// item is a set-aside that is collected now. Only asideCollect can give it, because its price is already agreed.
function finishSale(shop, by, cart, item) {
  mustBeOpen(shop);
  const { settings } = shop;
  const book = openBook(shop);
  const back = cart.back && takeBack(shop, by, cart, book);
  if (!cart.lines.length && !back) stop('Add something to sell first.');

  const priced = priceCart(shop, cart, Boolean(item));
  const deposit = item?.paid ?? 0;
  const due = priced.total - (back?.credit ?? 0) - deposit;
  sameAs(cart.shown, due, `The amount changed while you were here. It is ${format(Math.abs(due))} Ks now.`);
  if (!item && isBigDiscount(shop, priced)) mustBe(shop, by, 'bigDiscount', cart.approvedBy);

  let found = 0;
  const lines = priced.lines.map((line) => {
    if (!item) found += findMissing(shop, by, cart, book, line);
    const { variant, qty } = line;
    return { ...line, cost: item ? book.take(variant, 'aside', qty) : book.sell(variant, qty) };
  });

  if (due < 0 && back) mustBe(shop, by, 'refund', cart.approvedBy);
  const paid = due >= 0 ? takeMoney(shop, due, cart.payments) : giveMoney(shop, -due, cart.payments);

  const worth = lines.map((l) => l.total);
  const taxes = share(priced.tax, worth);
  const rounded = share(Math.max(0, paid.data.rounding), worth);
  lines.forEach((line, i) => Object.assign(line, { tax: taxes[i], rounded: rounded[i] }));

  const cost = sum(lines, (l) => l.cost);
  const data = {
    no: receiptNumber(shop),
    customer: cart.customer ?? null,
    note: cart.note ?? '',
    lines: lines.map(({ gross, net, ...line }) => line),
    total: priced.total,
    tax: priced.tax,
    taxPercent: settings.tax,
    level: priced.member?.name ?? null,
    due,
    ...paid.data,
    ...(back && { back: { sale: cart.back.sale, lines: back.lines, credit: back.credit, tax: back.tax, reason: cart.back.reason } }),
    ...(item && { aside: item.id }),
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
        returns: back ? back.total - back.tax : 0,
        rounding: -(back?.rounded ?? 0),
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
  const [credit, rounded] = [total('credit'), total('rounded')];
  return { lines, credit, rounded, total: total('total'), tax: total('tax'), cost: total('cost'), lost };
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
  if (!knowsCost(shop, variant)) stop(`${nameOf(shop, variant)} has no cost yet. Count it into the stock first.`);
  const value = missing * averageCost(shop, variant);
  book.put(variant, 'shop', missing, value);
  return value;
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

export function aside(shop, by, { customer, lines, off, payments, collectBy, shown, approvedBy }) {
  mustBeOpen(shop);
  if (!shop.customers[customer]) stop('Choose the customer first, so we know who to call.');
  checkCart(shop, { customer, lines, off });
  const priced = priceCart(shop, { customer, lines, off });
  sameAs(shown, priced.total, `The price changed while you were here. It is ${format(priced.total)} Ks now.`);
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
  const amounts = takeDeposit(shop, payments);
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

function takeDeposit(shop, payments) {
  if (payments.some((p) => !shop.settings.ways.includes(p.way) || !isMoney(p.amount))) stop('Check the payment.');
  const amounts = {};
  for (const { way, amount } of payments) amounts[way] = (amounts[way] ?? 0) + amount;
  return amounts;
}

const waiting = (shop, id) => {
  const item = shop.asides[id];
  return item?.status === 'waiting' ? item : stop('This one is already finished.');
};

const paidElsewhere = 'A payment was just saved in another window. Look at the amount again.';

export function asidePay(shop, by, { aside: id, payments, shown }) {
  mustBeOpen(shop);
  const item = waiting(shop, id);
  sameAs(shown, item.total - item.paid, paidElsewhere);
  const amount = sum(payments, (p) => p.amount);
  if (amount <= 0 || item.paid + amount > item.total) stop('Check the amount.');
  const amounts = takeDeposit(shop, payments);
  return { type: 'asidePay', data: { aside: id, amount }, entries: entries({ ...amounts, deposits: -amount }) };
}

export function asideCollect(shop, by, { aside: id, payments, shown }) {
  const item = waiting(shop, id);
  sameAs(shown, item.total - item.paid, paidElsewhere);
  const { customer, lines, off } = item;
  return finishSale(shop, by, { customer, lines, off, payments }, item);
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
// lastCount is the count before this one, so two people cannot take away the same missing piece twice.
export function count(shop, by, { place, lines, note = '' }) {
  mustBe(shop, by, 'stock');
  placeOk(place);
  if (!lines.length) stop('Count something first.');
  const book = openBook(shop);
  let brought = 0;
  for (const { variant, expected, counted, lastCount, cost } of lines) {
    if (!shop.variants[variant]) stop('This item is no longer in the shop.');
    if (!Number.isSafeInteger(counted) || counted < 0) stop('A count cannot be below zero.');
    if (shop.lastCount[`${place} ${variant}`] !== lastCount) stop(`${nameOf(shop, variant)} was just counted by somebody else.`);
    const change = counted - expected;
    if (change > 0) {
      if (!knowsCost(shop, variant) && !isMoney(cost)) stop(`Enter what one ${nameOf(shop, variant)} cost you.`);
      const value = countValue(shop, variant, change, cost);
      // New clothes come from the owner. Only a piece we already knew about is "found".
      if (!knowsCost(shop, variant)) brought += value;
      book.put(variant, place, change, value);
    }
    if (change < 0) {
      if (book.left(variant, place) < -change) stop(`${nameOf(shop, variant)} changed while you counted. Count it again.`);
      book.take(variant, place, -change);
    }
  }
  const value = sum(book.moves, (m) => m.value);
  return {
    type: 'count',
    data: { place, lines, note, value },
    moves: book.moves,
    entries: entries({ stock: value, owner: -brought, loss: brought - value }),
  };
}

export const knowsCost = (shop, variant) =>
  shop.lastCost[variant] !== undefined || stockOf(shop, variant).all > 0;

// What a difference is worth. The count screen shows this number, and the rule saves the same one.
export function countValue(shop, variant, change, cost = 0) {
  if (change < 0) return -costOf(stockOf(shop, variant), Math.min(-change, stockOf(shop, variant).all));
  return change * (knowsCost(shop, variant) ? averageCost(shop, variant) : cost);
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
  if (lines.some((l) => !shop.variants[l.variant] || !isPieces(l.qty))) stop('Check the pieces.');
  // An empty cost would make every sale look like pure profit.
  const noCost = lines.find((l) => !isMoney(l.cost));
  if (noCost) stop(`Enter what one ${nameOf(shop, noCost.variant)} cost you. Write 0 if it was free.`);
  return { type: 'order', data: { supplier, lines, note } };
}

// Transport is part of what the clothes cost us, so I share it over the pieces.
export function receive(shop, by, { order: id, lines, place, freight = 0, freightFrom = 'cash', last = false, shown }) {
  mustBe(shop, by, 'buy');
  placeOk(place);
  const from = shop.orders[id];
  if (!from?.open) stop('This order is already finished.');
  sameAs(shown, sum(from.lines, (l) => l.got), 'A delivery was just saved in another window. Look at what arrived again.');
  const arrived = lines.filter((l) => l.qty > 0);
  // Closing an order with nothing more coming is fine. Saving an empty delivery is not.
  if (!arrived.length && (!last || freight)) stop('Enter what arrived.');
  onlyOnce(arrived);
  if (!isMoney(freight)) stop('Check the transport money.');
  if (freight) mustHave(shop, freightFrom, freight);

  const costs = arrived.map(({ index, qty }) => {
    const line = from.lines[index];
    if (!line) stop('Choose a line from this order.');
    if (!isPieces(qty) || qty > line.qty - line.got) stop('That is more than we ordered.');
    return line.cost * qty;
  });
  const goods = sum(costs);
  const book = openBook(shop);
  // Free samples have no cost to share by, so I share by pieces.
  const extra = share(freight, goods ? costs : arrived.map((l) => l.qty));
  const got = arrived.map(({ index, qty }, i) => {
    book.put(from.lines[index].variant, place, qty, costs[i] + extra[i]);
    return { index, qty, value: costs[i] + extra[i] };
  });
  return {
    type: 'receive',
    data: { order: id, lines: got, goods, freight, place, last },
    moves: book.moves,
    entries: entries({ stock: goods + freight, suppliers: -goods, [freightFrom]: -freight }),
  };
}

// The supplier takes pieces back. The credit makes our debt smaller, and what is over comes back as money.
export function sendBack(shop, by, { order: id, index, place, qty, credit, refundTo = 'cash', note = '' }) {
  mustBe(shop, by, 'buy');
  const from = shop.orders[id] ?? stop('Choose the order.');
  const line = from.lines[index] ?? stop('Choose a piece from this order.');
  const { variant } = line;
  if (!['bad', 'shop', 'store'].includes(place)) stop('Choose where the pieces are.');
  if (!isPieces(qty) || qty > line.got - line.sent) stop('That is more than this order brought.');
  if (stockOf(shop, variant)[place] < qty) stop('There are not that many pieces there.');
  if (!isMoney(credit)) stop('Check the credit.');
  if (credit > line.cost * qty) stop(`These pieces cost ${format(line.cost * qty)} Ks. The supplier cannot give back more.`);
  isPocket(refundTo);
  const refund = Math.max(0, credit - from.owed);
  if (refund) drawerOpen(shop, refundTo);
  const book = openBook(shop);
  const cost = place === 'bad' ? 0 : book.take(variant, place, qty);
  if (place === 'bad') book.put(variant, 'bad', -qty, 0);
  return {
    type: 'sendBack',
    data: { order: id, index, qty, credit, refund, refundTo, note },
    moves: book.moves,
    entries: entries({ suppliers: credit - refund, [refundTo]: refund, stock: -cost, loss: cost - credit }),
  };
}

export function paySupplier(shop, by, { order: id, amount, from, ref = '', shown }) {
  mustBe(shop, by, 'buy');
  const { owed } = shop.orders[id] ?? stop('Choose the order.');
  sameAs(shown, owed, 'This debt just changed in another window. Look at the amount again.');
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
// Cash that moves while the day is closed would be missing tomorrow, and no closing paper could explain it.
const drawerOpen = (shop, pocket) => pocket === 'cash' && mustBeOpen(shop);
function mustHave(shop, pocket, amount) {
  isPocket(pocket);
  drawerOpen(shop, pocket);
  if (balance(shop, pocket) < amount) stop('There is not enough money there.', 'money');
}

// The first record of a real shop: the clothes and the money it already has.
export function start(shop, by, { stock, money }) {
  mustBe(shop, by, 'setup');
  if (shop.journal.length) stop('The shop already has records.');
  const book = openBook(shop);
  for (const { variant, place, qty, cost } of stock) {
    placeOk(place);
    if (!shop.variants[variant] || !isPieces(qty) || !isMoney(cost)) stop('Check the pieces and the cost.');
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

export function close(shop, by, { day, counted, notes, note = '', toBank = 0, approvedBy }) {
  if (mustBeOpen(shop).id !== day) stop('That day is already closed.');
  if (!isMoney(counted)) stop('Count the cash first.');
  const expected = balance(shop, 'cash');
  const difference = counted - expected;
  if (difference && !note.trim()) stop('The cash is different. Write what may have happened.', 'note');
  if (!isMoney(toBank) || toBank > counted) stop('You cannot take more than you counted.');
  if (difference || toBank) mustBe(shop, by, 'drawer', approvedBy);
  return {
    type: 'close',
    data: { expected, counted, difference, notes, note, toBank, ...(approvedBy && { approvedBy }) },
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
  drawerOpen(shop, to);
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
  drawerOpen(shop, pocket);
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
  if (!isMoney(item.salePrice ?? 0) || item.salePrice >= item.price) stop('The sale price must be lower than the price.');
  if (!item.variants.length) stop('Add at least one size.');
  const codes = item.variants.map((v) => v.code);
  if (!codes.every(isBarcode)) stop('A barcode can only have plain letters and numbers.');
  const taken = Object.values(shop.variants).some((v) => v.product !== item.id && codes.includes(v.code));
  if (taken || new Set(codes).size < codes.length) stop('Two items cannot have the same barcode.');
  return { type: 'product', data: item };
}

// Anyone at the counter can add a customer. Changing one needs a manager, because pieces may be waiting under that name.
export function customer(shop, by, { approvedBy, ...item }) {
  if (shop.customers[item.id]) mustBe(shop, by, 'customers', approvedBy);
  const phone = plainDigits(item.phone);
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
  if (!ROLES.includes(person.role)) stop('Choose the role.');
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
export function unhold(shop, by, { id }) {
  if (!shop.held[id]) stop('Somebody already opened this bill.');
  return { type: 'unhold', data: { id } };
}
export const backup = () => ({ type: 'backup', data: {} });

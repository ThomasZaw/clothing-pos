import { isBarcode } from './barcode.js';
import { ACCOUNTS, entries, EXPENSES, POCKETS } from './ledger.js';
import { format, isMoney, partOf, percentOf, plainDigits, priceLines, roundDown, settle, share, sum } from './money.js';
import { balance, forSale, openDay, priceOf, ROLES, stockOf } from './state.js';
import { costOf, openBook } from './stockbook.js';

// Every rule of the shop is here. Each function checks one action and returns the record to save.
// If something is not allowed, it stops with a message that staff can understand.

export class NotAllowed extends Error {
  constructor(message, code = 'stop', more) {
    super(message);
    Object.assign(this, { code }, more);
  }
}
const stop = (message, code, more) => {
  throw new NotAllowed(message, code, more);
};
const onlyOnce = (lines) =>
  new Set(lines.map((l) => l.index)).size === lines.length || stop('The same line is there twice.');
// shown is what the person saw on the screen. If another window changed it since, they must look again.
const sameAs = (shown, now, message) => shown === undefined || shown === now || stop(message, 'changed');
// The same for a form that was opened from a saved record. The older form must not bring old values back.
const unchanged = (was, now) => sameAs(was && JSON.stringify(was), JSON.stringify(now), 'This was just changed in another window. Close it and open it again.');
const isPieces = (n) => Number.isSafeInteger(n) && n > 0;
const DAY = 24 * 60 * 60 * 1000;
// Any day until the year 2100. A bigger number is not a day the calendar can show.
export const isDay = (at) => isMoney(at) && at < 4102444800000;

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

// shop.again: the record is already in the list and is only worked out once more (check.js).
// Then I don't ask who may do it, or a new rule would lock people out of their old backups.
function mustBe(shop, by, action, approvedBy) {
  if (shop.again || can(shop, by, action) || can(shop, approvedBy, action)) return;
  const who = NEEDS[action];
  stop(`${who === 'owner' ? 'An' : 'A'} ${who} needs to approve this.`, 'approval', { action });
}

const mustBeOpen = (shop) => openDay(shop) ?? stop('Open the day first.', 'closed');
// Every form that moves money knows which day was open when it opened. log.js asks this before each save.
export const sameDay = (shop, day) =>
  !day || openDay(shop)?.id === day || stop('The day was closed while this was open. Close it and open it again.', 'changed');

// ---------- Selling ----------

export function memberLevel(shop, customerId) {
  if (!shop.customers[customerId]) return null;
  const spent = spentBy(shop, customerId);
  const reached = (shop.settings.levels ?? []).filter((level) => spent >= level.from);
  return reached.sort((a, b) => a.from - b.from).at(-1) ?? null;
}

// After returns, and before the cash was rounded, so a full return leaves nothing behind.
export const spentBy = (shop, customerId) => shop.spent[customerId] ?? 0;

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
  // The member percent and the discount on the whole bill compete, and the better one wins.
  // A discount on one line is taken off first, so it can come together with either of them.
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
  if (hidden && !shop.again) stop(`${nameOf(shop, hidden.variant)} is not for sale now.`);
}

// Is this really a bill? One that waited in the browser or came out of a file can have anything in it.
export function isCart(shop, cart) {
  const { lines, customer, off, back } = cart ?? {};
  const isOff = (o) => o == null || isGoodDiscount(o);
  const isId = (id) => id === undefined || typeof id === 'string';
  const old = back && shop.sales.get(back.sale);
  const isBack = () => Boolean(old) && Array.isArray(back.lines) && back.lines.every((l) => old.lines[l?.index] && isPieces(l.qty));
  return Array.isArray(lines) && lines.every((l) => shop.variants[l?.variant] && isPieces(l.qty) && isOff(l.off))
    && (customer == null || customer in shop.customers) && isOff(off) && (!back || isBack()) && isId(cart.id) && isId(cart.bill);
}

// One record can sell, take back, or do both at once (an exchange).
export function sale(shop, by, cart) {
  if (cart.aside) stop('Collect this from the set aside list.');
  mustBeUnpaid(shop, cart.bill);
  mustBeAgreed(shop, cart);
  checkCart(shop, cart);
  return finishSale(shop, by, withYes(shop, cart));
}

// Everything a manager may have to agree to. It is asked before any money is taken, also before a first part.
function agree(shop, by, cart, item) {
  const book = openBook(shop);
  const back = cart.back && takeBack(shop, by, cart, book);
  if (!cart.lines.length && !back) stop('Add something to sell first.');

  const priced = priceCart(shop, cart, Boolean(item));
  const deposit = item?.paid ?? 0;
  const due = priced.total - (back?.credit ?? 0) - deposit;
  sameAs(cart.shown, due, `The amount changed while you were here. It is ${format(Math.abs(due))} Ks now.`);
  if (!item && isBigDiscount(shop, priced)) mustBe(shop, by, 'bigDiscount', cart.approvedBy);

  const found = item ? 0 : findMissing(shop, by, cart, book, priced.lines);
  return { book, back, priced, deposit, due, found };
}

// item is a set-aside that is collected now. Only asideCollect can give it, because its price is already agreed.
function finishSale(shop, by, cart, item) {
  mustBeOpen(shop);
  const { settings } = shop;
  const { book, back, priced, deposit, due, found } = agree(shop, by, cart, item);
  const lines = priced.lines.map((line) => {
    const { variant, qty } = line;
    return { ...line, cost: item ? book.take(variant, 'aside', qty) : book.sell(variant, qty) };
  });

  const parts = item ? [] : partsOf(shop, cart.bill);
  sameParts(cart.seen, parts);
  if (due < 0) {
    if (parts.length) stop('Give the money that is already in back first.');
    if (!givesMoneyBack(termsOf(shop, shop.sales.get(cart.back.sale))) && !shop.again) stop('This shop gives no money back. Add pieces for at least the same amount.');
    mustBe(shop, by, 'refund', cart.approvedBy);
  }
  const paid = due >= 0 ? takeMoney(shop, due, parts, cart.payments) : giveMoney(shop, by, -due, cart);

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
    ...(cart.bill && { bill: cart.bill }),
    terms: { refunds: givesMoneyBack(settings) ? 'money' : 'exchange', exchangeDays: settings.exchangeDays },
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

const isGoodDiscount = ({ kind, value }) => isMoney(value) && (kind === 'amount' || (kind === 'percent' && value <= 100));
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
  const isLate = Date.now() - old.at > termsOf(shop, old).exchangeDays * DAY;
  if (!cart.lines.length || isLate) mustBe(shop, by, 'refund', cart.approvedBy);
  // A damaged piece is a loss for the shop, even when the customer pays nothing and gets nothing.
  if (chosen.some((l) => l.damaged)) mustBe(shop, by, 'stock', cart.approvedBy);

  let lost = 0;
  lines.forEach((line, i) => {
    line.damaged = Boolean(chosen[i].damaged);
    if (line.damaged) lost += line.cost;
    book.put(line.variant, line.damaged ? 'bad' : 'shop', line.qty, line.damaged ? 0 : line.cost, 'back');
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
// All of them are asked at once, and sellAnyway is the list that was on the screen. A yes is only for that list.
function findMissing(shop, by, cart, book, lines) {
  const wanted = new Map();
  for (const { variant, qty } of lines) wanted.set(variant, (wanted.get(variant) ?? 0) + qty);
  const list = [...wanted]
    .map(([variant, qty]) => ({ variant, missing: qty - book.left(variant, 'shop') - book.left(variant, 'store') }))
    .filter((l) => l.missing > 0)
    .map((l) => ({ ...l, value: l.missing * averageCost(shop, l.variant) }));
  if (!list.length) return 0;
  const isAgreed = shop.again || cart.sellAnyway === true || JSON.stringify(cart.sellAnyway) === JSON.stringify(list);
  if (!isAgreed) {
    const [{ variant, missing }] = list;
    stop(`The system shows ${wanted.get(variant) - missing} left of ${nameOf(shop, variant)}.`, 'oversell', { list });
  }
  mustBe(shop, by, 'oversell', cart.approvedBy);
  for (const { variant, missing, value } of list) {
    if (!knowsCost(shop, variant)) stop(`${nameOf(shop, variant)} has no cost yet. Count it into the stock first.`);
    book.put(variant, 'shop', missing, value, 'found');
  }
  return sum(list, (l) => l.value);
}

// ---------- Money back, or only an exchange ----------

// A shop from before this setting has no answer yet. Its own words on the receipt say what it promised.
export const givesMoneyBack = ({ refunds, thanks }) => (refunds ? refunds === 'money' : !/no (cash|money) back/i.test(thanks ?? ''));

// What the shop promised on the day of this sale. A sale from before the last round did not keep it, so it follows the settings.
export const termsOf = (shop, sale) => sale.terms ?? shop.settings;

// The words on the paper come from the settings, so the paper and the till can never say two things.
export function returnWords({ refunds, exchangeDays }) {
  if (!refunds) return '';
  if (!exchangeDays) return 'Returns only when the manager agrees.';
  const days = `within ${exchangeDays} ${exchangeDays === 1 ? 'day' : 'days'}`;
  return refunds === 'money' ? `Money back or exchange ${days}.` : `Exchange ${days}. No money back.`;
}

// ---------- A bill that is paid in parts ----------

// Money that came into a wallet is ours to look after from that second. It waits as a deposit until the bill is finished.
export const partsOf = (shop, bill) => shop.bills[bill]?.parts ?? [];
const mustBeUnpaid = (shop, bill) => shop.bills[bill]?.isPaid && stop('This bill was already paid.');
// A payment that came or went in another window changes what is left to pay, and so the change.
const sameParts = (seen, parts) =>
  sameAs(seen?.join(), parts.map((p) => p.part).join(), 'Money for this bill came in or went out in another window. Look at the rest again.');

// The money came from this customer for these clothes. Nobody can use it for another bill.
function mustBeAgreed(shop, cart) {
  if (shop.again || !partsOf(shop, cart.bill).length) return;
  const what = ({ customer, lines, off, back }) =>
    JSON.stringify([customer ?? null, lines.map((l) => [l.variant, l.qty, l.off ?? null]), off ?? null, back ?? null]);
  if (what(cart) !== what(shop.bills[cart.bill].cart)) stop('Some money for this bill is already in, so it cannot change. Press Pay and take the money off first.');
}

// A manager who agreed before the first part does not have to come back for the rest. New missing pieces are a new question.
function withYes(shop, cart) {
  if (shop.again || cart.approvedBy || cart.sellAnyway || !partsOf(shop, cart.bill).length) return cart;
  const { approvedBy, sellAnyway } = shop.bills[cart.bill];
  return { ...cart, approvedBy, sellAnyway };
}

export function part(shop, by, { cart, way, amount, ref = '', shown, seen, ...yes }) {
  mustBeOpen(shop);
  const { bill, lines, customer, off, back } = cart;
  if (!bill || !isCart(shop, cart)) stop('Open the bill again.');
  mustBeUnpaid(shop, bill);
  mustBeAgreed(shop, cart);
  const parts = partsOf(shop, bill);
  sameParts(seen, parts);
  if (way === 'cash') stop('Take the cash last. It finishes the bill.');
  if (!shop.settings.ways.includes(way)) stop('This shop does not take that payment.');
  const left = dueOf(shop, cart) - sum(parts, (p) => p.amount);
  sameAs(shown, left, `The amount changed while you were here. It is ${format(left)} Ks now.`);
  if (!isPieces(amount) || amount >= left) stop('A part payment is less than the rest of the bill.');
  const { approvedBy, sellAnyway } = withYes(shop, { bill, ...yes });
  if (!shop.again) {
    checkCart(shop, cart);
    agree(shop, by, { lines, customer, off, back, approvedBy, sellAnyway });
  }
  // The bill is kept too, so any window can go on with it.
  return {
    type: 'part',
    data: {
      bill, way, amount, ref, cart: { bill, lines, customer, off, back },
      ...(approvedBy && { approvedBy }), ...(sellAnyway && { sellAnyway }),
    },
    entries: entries({ [way]: amount, deposits: -amount }),
  };
}

// With ask, everything is checked first. Only then the till says to hand the money back.
export function partBack(shop, by, { bill, part: id, approvedBy, ask }) {
  mustBeOpen(shop);
  const { way, amount } = partsOf(shop, bill).find((p) => p.part === id) ?? stop('This money was already given back or used.');
  mustHave(shop, by, way, amount, approvedBy);
  if (ask) stop(`Give the ${format(amount)} Ks back in ${ACCOUNTS[way].name} now. When it is sent, it leaves the books and this bill.`, 'sure');
  return {
    type: 'partBack',
    data: { bill, part: id, ...(approvedBy && { approvedBy }) },
    entries: entries({ deposits: amount, [way]: -amount }),
  };
}

// ---------- Taking and giving money ----------

// parts are already in the books. They only leave the deposits now.
function takeMoney(shop, due, parts, more = []) {
  const { cashStep, ways } = shop.settings;
  const payments = [...parts, ...more.map(({ part: _, ...pay }) => pay)];
  if (payments.filter((p) => p.way === 'cash').length > 1) stop('Enter the cash once.');
  for (const pay of payments.slice(parts.length)) {
    if (!ways.includes(pay.way)) stop('This shop does not take that payment.');
    if (!isMoney(pay.way === 'cash' ? pay.given : pay.amount)) stop('Check the amount.');
  }
  const result = settle(due, payments, cashStep);
  if (!result.ok) stop(result.over ? 'That is more than the price.' : 'The payment is not complete yet.', 'money');
  const amounts = { rounding: result.rounding };
  const used = payments.map((pay) => ({ ...pay, amount: pay.way === 'cash' ? result.cash : pay.amount }));
  for (const { way, amount, part: id } of used) {
    const account = id ? 'deposits' : way;
    amounts[account] = (amounts[account] ?? 0) + amount;
  }
  return { amounts, data: { payments: used, rounding: result.rounding, change: result.change } };
}

function giveMoney(shop, by, amount, { payments = [], approvedBy }) {
  const way = payments[0]?.way ?? 'cash';
  if (!shop.settings.ways.includes(way)) stop('This shop does not use that payment.');
  const given = way === 'cash' ? roundDown(amount, shop.settings.cashStep) : amount;
  mustHave(shop, by, way, given, approvedBy);
  return {
    amounts: { [way]: -given, rounding: given - amount },
    data: { payments: [{ way, amount: -given, ref: payments[0]?.ref }], rounding: given - amount, change: 0 },
  };
}

// ---------- Setting aside ----------

export function aside(shop, by, { customer, lines, off, bill, payments, collectBy, shown, approvedBy, now = Date.now() }) {
  mustBeOpen(shop);
  mustBeUnpaid(shop, bill);
  if (partsOf(shop, bill).length) stop('Some money for this bill is already in. Press Pay to finish it.');
  if (collectBy != null && !(isDay(collectBy) && (shop.again || collectBy > now))) stop('Choose a day that is not over yet.');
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
    data: { no: asideNumber(shop), customer, lines: kept, off: promise ?? null, total: priced.total, paid: amount, collectBy, ...(bill && { bill }), ...(approvedBy && { approvedBy }) },
    moves: book.moves,
    entries: entries({ ...amounts, deposits: -amount }),
  };
}

const asideNumber = (shop) => `${shop.settings.letters}-A${String(Object.keys(shop.asides).length + 1).padStart(4, '0')}`;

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

export function asideCancel(shop, by, { aside: id, fee = 0, way = 'cash', shown, approvedBy }) {
  mustBeOpen(shop);
  mustBe(shop, by, 'refund', approvedBy);
  const item = waiting(shop, id);
  sameAs(shown, item.paid, paidElsewhere);
  if (!isMoney(fee) || fee > item.paid) stop('The fee cannot be more than the customer paid.');
  const refund = item.paid - fee;
  if (!shop.settings.ways.includes(way)) stop('This shop does not use that payment.');
  if (refund) mustHave(shop, by, way, refund, approvedBy);
  const book = openBook(shop);
  for (const { variant, qty } of item.lines) book.shift(variant, 'aside', 'shop', qty);
  return {
    type: 'asideCancel',
    data: { aside: id, fee, refund, way, ...(approvedBy && { approvedBy }) },
    moves: book.moves,
    entries: entries({ deposits: item.paid, [way]: -refund, fees: -fee }),
  };
}

// ---------- Stock ----------

const changedValue = 'The cost of these pieces changed while you were here. Look at the amount again.';

const placeOk = (place) => ['shop', 'store'].includes(place) || stop('Choose the shop floor or the storeroom.');

// Filling the shelves from the storeroom is everybody's work, so nobody has to approve it. The history says who did it.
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
// brought is what the owner put in. An older record does not say it, then only a size without a cost was new.
export function count(shop, by, { place, lines, note = '', shown, ...saved }) {
  mustBe(shop, by, 'stock');
  placeOk(place);
  if (!lines.length) stop('Count something first.');
  const book = openBook(shop);
  let brought = 0;
  const isOld = shop.again && saved.brought === undefined;
  for (const { variant, expected, counted, lastCount, cost } of lines) {
    if (!shop.variants[variant]) stop('This item is no longer in the shop.');
    if (!Number.isSafeInteger(counted) || counted < 0) stop('A count cannot be below zero.');
    if (shop.lastCount[`${place} ${variant}`] !== lastCount) stop(`${nameOf(shop, variant)} was just counted by somebody else.`);
    const change = counted - expected;
    if (change > 0) {
      if (!knowsCost(shop, variant) && !isMoney(cost)) stop(`Enter what one ${nameOf(shop, variant)} cost you.`);
      const value = countValue(shop, variant, change, cost);
      // New clothes come from the owner. Only a piece we already knew about is "found".
      const isNew = !knowsCost(shop, variant) || (!isOld && isFirstCount(shop, variant, place));
      if (isNew) brought += value;
      book.put(variant, place, change, value, isNew ? 'new' : 'found');
    }
    if (change < 0) {
      if (book.left(variant, place) < -change) stop(`${nameOf(shop, variant)} changed while you counted. Count it again.`);
      book.take(variant, place, -change);
    }
  }
  const value = sum(book.moves, (m) => m.value);
  sameAs(shown, value, changedValue);
  return {
    type: 'count',
    data: { place, lines, note, value, brought },
    moves: book.moves,
    entries: entries({ stock: value, owner: -brought, loss: brought - value }),
  };
}

// The first stock of a new item is often in two rooms, and people count one room after the other.
// So the first count of the second room is still first stock, when the item came in through a count.
function isFirstCount(shop, variant, place) {
  const moves = shop.stock[variant]?.moves ?? [];
  return moves[0]?.type === 'count' && !moves.some((m) => m.place === place);
}

export const knowsCost = (shop, variant) =>
  shop.lastCost[variant] !== undefined || stockOf(shop, variant).all > 0;

// What a difference is worth. The count screen shows this number. If a delivery changes it, the rule asks to look again.
export function countValue(shop, variant, change, cost = 0) {
  if (change < 0) return -costOf(stockOf(shop, variant), Math.min(-change, stockOf(shop, variant).all));
  return change * (knowsCost(shop, variant) ? averageCost(shop, variant) : cost);
}

export function averageCost(shop, variant) {
  const { all, value } = stockOf(shop, variant);
  return all ? Math.round(value / all) : (shop.lastCost[variant] ?? 0);
}

// What the supplier asked for one, without the transport. The next order starts from it.
export const supplierPrice = (shop, variant) => shop.lastPrice[variant] ?? averageCost(shop, variant);

export function damage(shop, by, { variant, place, qty, note, shown }) {
  mustBe(shop, by, 'stock');
  placeOk(place);
  if (!isPieces(qty) || stockOf(shop, variant)[place] < qty) stop('There are not that many pieces there.');
  if (!note?.trim()) stop('Write what happened.');
  const book = openBook(shop);
  const cost = book.take(variant, place, qty);
  sameAs(shown, cost, changedValue);
  book.put(variant, 'bad', qty, 0);
  return { type: 'damage', data: { variant, place, qty, note }, moves: book.moves, entries: entries({ stock: -cost, loss: cost }) };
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
export function receive(shop, by, { order: id, lines, place, freight = 0, freightFrom = 'cash', last = false, shown, approvedBy }) {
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
  if (freight) spendFrom(shop, by, freightFrom, freight, approvedBy);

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
    data: { order: id, lines: got, goods, freight, place, last, ...(approvedBy && { approvedBy }) },
    moves: book.moves,
    entries: entries({ stock: goods + freight, suppliers: -goods, [freightFrom]: -freight }),
  };
}

// The supplier takes pieces back. The credit makes our debt smaller, and what is over comes back as money.
export function sendBack(shop, by, { order: id, index, place, qty, credit, refundTo = 'cash', note = '', shown }) {
  mustBe(shop, by, 'buy');
  const from = shop.orders[id] ?? stop('Choose the order.');
  sameAs(shown, from.owed, changedDebt);
  const line = from.lines[index] ?? stop('Choose a piece from this order.');
  const { variant } = line;
  if (!['bad', 'shop', 'store'].includes(place)) stop('Choose where the pieces are.');
  if (!isPieces(qty) || qty > line.got - line.sent) stop('That is more than this order brought.');
  if (stockOf(shop, variant)[place] < qty) stop('There are not that many pieces there.');
  if (!isMoney(credit)) stop('Check the credit.');
  if (credit > line.cost * qty && !shop.again) stop(`These pieces cost ${format(line.cost * qty)} Ks. The supplier cannot give back more.`);
  isPocket(refundTo);
  const refund = Math.max(0, credit - from.owed);
  if (refund) drawerOpen(shop, refundTo);
  const book = openBook(shop);
  const cost = place === 'bad' ? 0 : book.take(variant, place, qty);
  if (place === 'bad') book.put(variant, 'bad', -qty, 0);
  return {
    type: 'sendBack',
    data: { order: id, index, place, qty, credit, refund, refundTo, note },
    moves: book.moves,
    entries: entries({ suppliers: credit - refund, [refundTo]: refund, stock: -cost, loss: cost - credit }),
  };
}

const changedDebt = 'This debt just changed in another window. Look at the amount again.';

export function paySupplier(shop, by, { order: id, amount, from, ref = '', shown, had, approvedBy }) {
  mustBe(shop, by, 'buy');
  const { owed } = shop.orders[id] ?? stop('Choose the order.');
  sameAs(shown, owed, changedDebt);
  if (!isMoney(amount) || !amount || amount > owed) stop('Check the amount.');
  spendFrom(shop, by, from, amount, approvedBy, had);
  return {
    type: 'paySupplier',
    data: { order: id, amount, from, ref, ...(approvedBy && { approvedBy }) },
    entries: entries({ suppliers: amount, [from]: -amount }),
  };
}

// ---------- Money ----------

const isPocket = (pocket) => POCKETS.includes(pocket) || stop('Choose where the money is.');
// Cash that moves while the day is closed would be missing tomorrow, and no closing paper could explain it.
const drawerOpen = (shop, pocket) => pocket === 'cash' && !shop.again && mustBeOpen(shop);

// Every kyat that leaves goes through here. A manager may use the drawer. The bank and the wallets are the owner's.
// had is the balance the person saw. The question said how much stays there, so it has to be true.
function mustHave(shop, by, pocket, amount, approvedBy, had) {
  isPocket(pocket);
  drawerOpen(shop, pocket);
  if (pocket !== 'cash') mustBe(shop, by, 'money', approvedBy);
  sameAs(had, balance(shop, pocket), 'Money came in or went out there while you were here. Look at the amount again.');
  if (balance(shop, pocket) < amount) stop('There is not enough money there.', 'money');
}

// Where a cost or a supplier can be paid from. Card money first has to arrive in the bank.
export const spendingPockets = ({ settings }) => ['cash', ...['kbz', 'wave'].filter((w) => settings.ways.includes(w)), 'bank'];
function spendFrom(shop, by, pocket, amount, approvedBy, had) {
  if (!shop.again && !spendingPockets(shop).includes(pocket)) stop('This shop does not use that to pay.');
  mustHave(shop, by, pocket, amount, approvedBy, had);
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

export function close(shop, by, { day, counted, notes, note = '', toBank = 0, shown, approvedBy }) {
  if (mustBeOpen(shop).id !== day) stop('That day is already closed.');
  if (!isMoney(counted)) stop('Count the cash first.');
  const expected = balance(shop, 'cash');
  // A sale in another window is not in the notes on the table. Counting that as missing would be wrong.
  sameAs(shown, expected, 'Money went in or out of the drawer while you counted. Count it again.');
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

export function expense(shop, by, { kind, amount, from, note = '', had, approvedBy }) {
  mustBe(shop, by, 'expense');
  if (!EXPENSES.includes(kind)) stop('Choose what it was for.');
  if (!isMoney(amount) || !amount) stop('Enter the amount.');
  spendFrom(shop, by, from, amount, approvedBy, had);
  return {
    type: 'expense',
    data: { kind, amount, from, note, ...(approvedBy && { approvedBy }) },
    entries: entries({ [kind]: amount, [from]: -amount }),
  };
}

// The tax inside the prices was never our money. Paying it makes the debt smaller, and is not a cost.
export function payTax(shop, by, { amount, from, note = '', shown, had }) {
  mustBe(shop, by, 'money');
  const owed = -balance(shop, 'tax');
  sameAs(shown, owed, 'The tax changed while you were here. Look at the amount again.');
  if (!isMoney(amount) || !amount || amount > owed) stop('Check the amount.');
  spendFrom(shop, by, from, amount, undefined, had);
  return { type: 'payTax', data: { amount, from, note }, entries: entries({ tax: amount, [from]: -amount }) };
}

export function transfer(shop, by, { from, to, amount, fee = 0, note = '', had }) {
  mustBe(shop, by, 'money');
  if (!isMoney(amount) || !amount || !isMoney(fee)) stop('Enter the amount.');
  if (from === to) stop('Choose two different places.');
  if (from !== 'owner') mustHave(shop, by, from, amount + fee, undefined, had);
  if (to !== 'owner') isPocket(to);
  drawerOpen(shop, to);
  return {
    type: 'transfer',
    data: { from, to, amount, fee, note },
    entries: entries({ [from]: -amount - fee, [to]: amount, bankfees: fee }),
  };
}

// Checks a wallet or bank against its own app, and writes down any difference.
export function checkPocket(shop, by, { pocket, counted, note = '', shown }) {
  mustBe(shop, by, 'money');
  isPocket(pocket);
  drawerOpen(shop, pocket);
  if (!isMoney(counted)) stop('Enter what the app shows.');
  sameAs(shown, balance(shop, pocket), 'Money came in or went out while you were here. Look at the app again.');
  const difference = counted - balance(shop, pocket);
  if (difference && !note.trim()) stop('It is different. Write what may have happened.', 'note');
  return {
    type: 'checkPocket',
    data: { pocket, counted, note },
    entries: entries({ [pocket]: difference, difference: -difference }),
  };
}

// ---------- Lists ----------

export function product(shop, by, { was, ...item }) {
  mustBe(shop, by, 'setup');
  unchanged(was, shop.products[item.id]);
  if (!item.name?.trim()) stop('Give it a name.');
  if (!isMoney(item.price) || !item.price) stop('Enter the price.');
  if (!isMoney(item.salePrice ?? 0) || item.salePrice >= item.price) stop('The sale price must be lower than the price.');
  if (!item.variants.length) stop('Add at least one size.');
  const codes = item.variants.map((v) => v.code);
  if (!codes.every(isBarcode)) stop('A barcode can only have plain letters, numbers and signs from an English keyboard.');
  const taken = Object.values(shop.variants).some((v) => v.product !== item.id && codes.includes(v.code));
  if (taken || new Set(codes).size < codes.length) stop('Two items cannot have the same barcode.');
  return { type: 'product', data: item };
}

// Anyone at the counter can add a customer. Changing one needs a manager, because pieces may be waiting under that name.
// Who agreed is kept in the record, but not with the customer (state.js), or it would open the next change too.
export function customer(shop, by, { approvedBy, was, ...item }) {
  unchanged(was, shop.customers[item.id]);
  if (shop.customers[item.id]) mustBe(shop, by, 'customers', approvedBy);
  const phone = plainDigits(item.phone);
  if (!item.name?.trim()) stop('Enter the name.');
  if (phone.length < 7) stop('Check the phone number.');
  const same = Object.values(shop.customers).find((c) => c.phone === phone && c.id !== item.id);
  if (same) stop(`${same.name} already has this number.`);
  return { type: 'customer', data: { ...item, name: item.name.trim(), phone, ...(approvedBy && { approvedBy }) } };
}

export function supplier(shop, by, item) {
  mustBe(shop, by, 'buy');
  if (!item.name?.trim()) stop('Enter the name.');
  return { type: 'supplier', data: item };
}

export function staff(shop, by, { was, ...person }) {
  // The very first person makes the shop, so there is nobody to ask yet.
  if (Object.keys(shop.staff).length) mustBe(shop, by, 'setup');
  unchanged(was, shop.staff[person.id]);
  if (!person.name?.trim()) stop('Enter the name.');
  if (!ROLES.includes(person.role)) stop('Choose the role.');
  if (typeof person.pin !== 'string' || !/^\d{4}$/.test(person.pin)) stop('The PIN needs 4 numbers.');
  const others = Object.values(shop.staff).filter((s) => s.id !== person.id && s.active);
  if (others.some((s) => s.pin === person.pin)) stop('Choose a different PIN.');
  const owners = [...others, person].filter((s) => s.role === 'owner' && s.active);
  if (!owners.length) stop('The shop needs at least one owner.');
  return { type: 'staff', data: person };
}

const isWords = (text) => typeof text === 'string' && text.trim() !== '';
const SETTINGS = {
  name: [isWords, 'Give the shop a name.'],
  letters: [isBarcode, 'The letters for receipts must be plain letters.'],
  look: [isWords, 'Choose a look.'],
  tax: [(n) => isMoney(n) && n <= 50, 'Tax must be between 0 and 50.'],
  cashStep: [isPieces, 'Choose how cash is rounded.'],
  ways: [(list) => Array.isArray(list) && list.length > 0 && list.every((w) => POCKETS.includes(w)), 'Keep at least one payment type.'],
  discountLimit: [(n) => isMoney(n) && n <= 100, 'The discount must be between 0 and 100.'],
  exchangeDays: [isMoney, 'Check the days.'],
  lowAt: [isMoney, 'Check the number of pieces.'],
  levels: [(list) => Array.isArray(list) && list.every((l) => isMoney(l.from) && isMoney(l.percent) && l.percent <= 100), 'Check the member levels.'],
};
// A shop cannot work without these. refunds came later, so an older shop may not have it (see givesMoneyBack).
export const NEEDED = Object.keys(SETTINGS);
SETTINGS.refunds = [(text) => ['money', 'exchange'].includes(text), 'Choose if the shop gives money back.'];

// was is what the form showed for the same fields.
export function settings(shop, by, { was, ...data }) {
  if (Object.keys(shop.staff).length) mustBe(shop, by, 'setup');
  for (const [key, value] of Object.entries(data)) {
    if (was) unchanged([was[key]], [shop.settings[key]]);
    const [isGood, message] = SETTINGS[key] ?? [];
    if (isGood && !isGood(value)) stop(message);
  }
  return { type: 'settings', data };
}

export function hold(shop, by, data) {
  const isCounted = [data.pieces, data.total].every((n) => n === undefined || Number.isSafeInteger(n));
  if (!isCart(shop, data.cart) || !isCounted) stop('There is nothing to hold.');
  mustBeUnpaid(shop, data.cart.bill);
  mustBeAgreed(shop, data.cart);
  return { type: 'hold', data };
}
export function unhold(shop, by, { id }) {
  if (!shop.held[id]) stop('Somebody already opened this bill.');
  return { type: 'unhold', data: { id } };
}
// records is how many the file has. A sale made while it was written is not in it.
export function backup(shop, by, { records } = {}) {
  if (records !== undefined && !isMoney(records)) stop('Save the backup again.');
  return { type: 'backup', data: records === undefined ? {} : { records } };
}

// Money is always a whole number of kyats, so nothing gets lost in decimals.

export const isMoney = (n) => Number.isSafeInteger(n) && n >= 0;
export const sum = (list, pick = (x) => x) => list.reduce((total, item) => total + pick(item), 0);
export const percentOf = (amount, percent) => Math.floor((amount * percent) / 100);
export const roundDown = (amount, step) => (step > 1 ? Math.floor(amount / step) * step : amount);

// An amount that was typed wrong is not a number. The screen shows ? until it is right.
export function format(amount) {
  if (Number.isNaN(amount)) return '?';
  const digits = String(Math.abs(amount)).replace(/\B(?=(\d{3})+$)/g, ',');
  return amount < 0 ? `-${digits}` : digits;
}

// Myanmar keyboards write ၄၅၆၀၀ for 45600.
export const plainDigits = (text) =>
  String(text ?? '').replace(/[၀-၉]/g, (digit) => digit.charCodeAt(0) - 0x1040).replace(/\D/g, '');

// "-50,000" and "5k" are not amounts. It is better to ask again than to guess what they mean.
export function isMoneyText(text) {
  const plain = String(text ?? '').replace(/[,\s]/g, '');
  return /^[\d၀-၉]*(\.[\d၀-၉]{0,2})?$/.test(plain) || /^[\d၀-၉]{1,3}(\.[\d၀-၉]{3})+$/.test(plain);
}

// Reads kyats the way people type them: 45,600 or 45.600 or 45,600.00. Kyats have no decimals, so those are left out.
export function typedMoney(text) {
  const plain = String(text ?? '').replace(/[,\s]/g, '');
  const whole = /^[\d၀-၉]{1,3}(\.[\d၀-၉]{3})+$/.test(plain) ? plain : plain.split('.')[0];
  return Number(plainDigits(whole).slice(0, 11));
}

// Splits an amount so the parts always add up to it. The largest leftovers get the last kyats.
export function share(amount, weights) {
  const total = sum(weights);
  if (!total) return weights.map(() => 0);
  const parts = weights.map((weight) => Math.floor((amount * weight) / total));
  const order = weights
    .map((weight, index) => ({ index, left: (amount * weight) % total }))
    .sort((a, b) => b.left - a.left || a.index - b.index);
  const missing = amount - sum(parts);
  for (const { index } of order.slice(0, missing)) parts[index] += 1;
  return parts;
}

// off: { kind: 'percent' | 'amount', value }
export function discountOn(amount, off) {
  if (!off?.value) return 0;
  return off.kind === 'percent' ? percentOf(amount, off.value) : Math.min(amount, off.value);
}

// First the discount on each line, then the discount on the whole sale.
export function priceLines(lines, off) {
  const priced = lines.map((line) => {
    const gross = line.price * line.qty;
    return { ...line, gross, net: gross - discountOn(gross, line.off) };
  });
  const net = sum(priced, (line) => line.net);
  const wholeOff = discountOn(net, off);
  const parts = share(wholeOff, priced.map((line) => line.net));
  const done = priced.map((line, i) => ({ ...line, total: line.net - parts[i] }));
  return { lines: done, gross: sum(done, (l) => l.gross), net, wholeOff, total: net - wholeOff };
}

// What some pieces of a line are worth when others already came back.
// Counting from the start means all the pieces together give exactly the line total.
export function partOf(amount, qty, before, take) {
  const upTo = (pieces) => Math.floor((amount * pieces) / qty);
  return upTo(before + take) - upTo(before);
}

// payments: [{ way: 'cash', given }] or [{ way: 'kbz', amount }]. Cash covers what the others leave.
export function settle(due, payments, cashStep) {
  const cash = payments.find((p) => p.way === 'cash');
  const other = sum(payments.filter((p) => p.way !== 'cash'), (p) => p.amount);
  const left = due - other;
  if (left < 0) return { ok: false, over: -left, left: 0 };
  const cashDue = cash ? roundDown(left, cashStep) : left;
  const given = cash?.given ?? 0;
  if (given < cashDue) return { ok: false, over: 0, left: cashDue - given };
  return { ok: true, cash: cash ? cashDue : 0, rounding: left - cashDue, change: given - cashDue };
}

// Notes a customer is likely to hand over.
export function likelyCash(due) {
  const amounts = [1000, 5000, 10000, 50000, 100000].map((note) => Math.ceil(due / note) * note);
  return [...new Set(amounts)].filter((amount) => amount > due).slice(0, 3);
}

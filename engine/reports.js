import { ACCOUNTS } from './ledger.js';
import { sum } from './money.js';
import { balance, stockOf } from './state.js';

// Questions an owner asks. Every answer comes from the same records, so the screens always agree.

const DAY = 24 * 60 * 60 * 1000;
export const startOfDay = (at = Date.now()) => new Date(at).setHours(0, 0, 0, 0);

export function daysBack(days, now = Date.now()) {
  const from = new Date(startOfDay(now));
  from.setDate(from.getDate() - days + 1);
  return { from: from.getTime(), to: now };
}

// Whole days and whole months of the calendar here in this place. to is the last thousandth of a second before the next one.
export const PERIODS = { today: 'Today', yesterday: 'Yesterday', days30: '30 days', month: 'This month', lastMonth: 'Last month', dates: 'Two dates' };
export function periodOf(kind, now = Date.now(), dates = {}) {
  const day = new Date(startOfDay(now));
  const month = (n) => new Date(day.getFullYear(), day.getMonth() + n, 1).getTime();
  const daysFrom = (at, n) => new Date(at).setDate(new Date(at).getDate() + n);
  if (kind === 'today') return { from: day.getTime(), to: now };
  if (kind === 'yesterday') return { from: daysFrom(day, -1), to: day.getTime() - 1 };
  if (kind === 'month') return { from: month(0), to: now };
  if (kind === 'lastMonth') return { from: month(-1), to: month(0) - 1 };
  if (kind === 'days30') return daysBack(30, now);
  const [first, last] = [dates.from, dates.to].map((d) => startOfDay(new Date(`${d}T00:00`))).sort((a, b) => a - b);
  return { from: first, to: daysFrom(last, 1) - 1 };
}

// From opening to closing. A shop that sells past midnight has one day here and two in the calendar.
export const tradingDay = (day, now = Date.now()) => ({ from: day.openedAt, to: day.closedAt ?? now });

// How many records are newer than the last backup file. null when nobody knows: no file yet, or one from an older version.
export const sinceBackup = (shop) => (shop.backupSize === null ? null : shop.seen.size - shop.backupSize - 1);

const inside = ({ from, to }) => ({ at }) => at >= from && at <= to;
const salesIn = (shop, period) => [...shop.sales.values()].filter(inside(period));

// How much each account moved in a period. Income is minus in the ledger, so I turn it around.
export function profit(shop, period) {
  const moved = {};
  for (const { entries } of shop.journal.filter(inside(period))) {
    for (const { account, amount } of entries) moved[account] = (moved[account] ?? 0) + amount;
  }
  const of = (kind, sign) =>
    Object.entries(ACCOUNTS)
      .filter(([id, account]) => account.kind === kind && moved[id])
      .map(([id, { name }]) => ({ id, name, amount: sign * moved[id] }));

  const income = of('income', -1);
  const costs = of('cost', 1);
  const sales = -(moved.sales ?? 0) - (moved.returns ?? 0);
  const gross = sales - (moved.cost ?? 0);
  const net = sum(income, (r) => r.amount) - sum(costs, (r) => r.amount);
  return { sales, gross, net, income, costs };
}

export function owned(shop) {
  const list = (kind, sign) =>
    Object.entries(ACCOUNTS)
      .filter(([, account]) => account.kind === kind)
      .map(([id, { name }]) => ({ id, name, amount: sign * balance(shop, id) }));
  const has = list('asset', 1);
  const owes = list('debt', -1);
  return { has, owes, worth: sum(has, (r) => r.amount) - sum(owes, (r) => r.amount) };
}

export function byDay(shop, period) {
  const days = new Map();
  for (let at = startOfDay(period.from); at <= period.to; at = startOfDay(at + DAY * 1.5)) days.set(at, 0);
  for (const { at, entries } of shop.journal.filter(inside(period))) {
    const earned = sum(entries.filter((e) => ['sales', 'returns'].includes(e.account)), (e) => -e.amount);
    if (earned) days.set(startOfDay(at), (days.get(startOfDay(at)) ?? 0) + earned);
  }
  return [...days].map(([at, amount]) => ({ at, amount }));
}

// What sold, after taking away what came back. keyOf decides the grouping: product, size, colour.
export function bestSellers(shop, period, keyOf) {
  const rows = new Map();
  const add = (variant, qty, total, cost) => {
    const key = keyOf(shop.variants[variant]);
    const row = rows.get(key) ?? { key, qty: 0, total: 0, profit: 0 };
    rows.set(key, { key, qty: row.qty + qty, total: row.total + total, profit: row.profit + total - cost });
  };
  for (const sale of salesIn(shop, period)) {
    for (const line of sale.lines) add(line.variant, line.qty, line.total - line.tax, line.cost);
    for (const line of sale.back?.lines ?? []) add(line.variant, -line.qty, line.tax - line.total, -line.cost);
  }
  return [...rows.values()].sort((a, b) => b.total - a.total);
}

// After returns: an exchange is one piece sold and one piece back, so it adds nothing.
export function counts(shop, period) {
  const sales = salesIn(shop, period);
  const real = sales.filter((sale) => sale.lines.length);
  const qty = (lines = []) => sum(lines, (l) => l.qty);
  const pieces = sum(sales, (sale) => qty(sale.lines) - qty(sale.back?.lines));
  // The same money as in the profit: after returns and without tax.
  const total = profit(shop, period).sales;
  return {
    sales: real.length,
    pieces,
    average: real.length ? Math.round(total / real.length) : 0,
  };
}

export function lowStock(shop) {
  return Object.values(shop.variants)
    .filter((v) => v.active && shop.products[v.product].active)
    .map((variant) => ({ variant, left: stockOf(shop, variant.id).free }))
    .filter(({ left }) => left <= shop.settings.lowAt)
    .sort((a, b) => a.left - b.left);
}

// Clothes that sit on the shelf hold money that could buy something better.
export function sleeping(shop, days = 45, now = Date.now()) {
  const lastSold = new Map();
  for (const sale of shop.sales.values()) {
    for (const { variant } of sale.lines) lastSold.set(shop.variants[variant].product, sale.at);
  }
  return Object.values(shop.products)
    .map((product) => {
      const own = Object.values(shop.variants).filter((v) => v.product === product.id);
      const stock = own.map((v) => stockOf(shop, v.id));
      // Something that never sold is as old as its first day in the shop.
      const arrived = Math.min(now, ...own.map((v) => shop.stock[v.id]?.moves[0]?.at ?? now));
      const since = Math.floor((now - (lastSold.get(product.id) ?? arrived)) / DAY);
      return { product, since, qty: sum(stock, (s) => s.all), value: sum(stock, (s) => s.value) };
    })
    .filter(({ since, qty }) => since >= days && qty > 0)
    .sort((a, b) => b.value - a.value);
}

// First stock, a delivery, or new clothes that came in through a count. An older count does not say "new",
// but then the very first move of a size was one.
const isArrival = (m, isFirst) => ['start', 'receive'].includes(m.type) || (m.type === 'count' && m.qty > 0 && (isFirst || m.why === 'new'));

// Of everything we had, how much did we sell? Over 60% in a season is healthy for clothes.
export function sellThrough(shop, period, product, sold) {
  const own = Object.values(shop.variants).filter((v) => v.product === product);
  const all = own.map((v) => shop.stock[v.id]?.moves ?? []);
  const firsts = new Set(all.map(([first]) => first));
  // What came or went after these days does not change them.
  const moves = all.flat().filter((m) => m.place !== 'bad');
  const before = sum(moves.filter((m) => m.at < period.from), (m) => m.qty);
  const arrived = sum(moves.filter((m) => inside(period)(m) && isArrival(m, firsts.has(m))), (m) => m.qty);
  const had = before + arrived;
  return had > 0 ? Math.min(100, Math.max(0, Math.round((sold / had) * 100))) : 0;
}

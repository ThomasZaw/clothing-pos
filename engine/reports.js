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
  return { sales, gross, net, income, costs, margin: sales ? Math.round((gross / sales) * 100) : 0 };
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

export function counts(shop, period) {
  const sales = salesIn(shop, period);
  const real = sales.filter((sale) => sale.lines.length);
  const pieces = sum(real, (sale) => sum(sale.lines, (l) => l.qty));
  const total = sum(real, (sale) => sale.total);
  return {
    sales: real.length,
    pieces,
    average: real.length ? Math.round(total / real.length) : 0,
    perSale: real.length ? pieces / real.length : 0,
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
      const since = Math.floor((now - (lastSold.get(product.id) ?? 0)) / DAY);
      return { product, since, qty: sum(stock, (s) => s.all), value: sum(stock, (s) => s.value) };
    })
    .filter(({ since, qty }) => since >= days && qty > 0)
    .sort((a, b) => b.value - a.value);
}

// Of everything we had, how much did we sell? Over 60% in a season is healthy for clothes.
export function sellThrough(shop, period, product) {
  const own = Object.values(shop.variants).filter((v) => v.product === product);
  const left = sum(own, (v) => stockOf(shop, v.id).all);
  const sold = bestSellers(shop, period, (v) => v.product).find((r) => r.key === product)?.qty ?? 0;
  return sold + left > 0 ? Math.round((sold / (sold + left)) * 100) : 0;
}

import { sum } from './money.js';

// Every movement of money goes from one account to another.
// Plus is debit, minus is credit, so one record always adds up to zero.
// What we have and what we spend grows with plus. What we owe and what we earn grows with minus.
export const ACCOUNTS = {
  cash: { name: 'Cash drawer', kind: 'asset' },
  kbz: { name: 'KBZPay', kind: 'asset' },
  wave: { name: 'WavePay', kind: 'asset' },
  card: { name: 'Card payments', kind: 'asset' },
  bank: { name: 'Bank', kind: 'asset' },
  stock: { name: 'Stock', kind: 'asset' },
  suppliers: { name: 'Owed to suppliers', kind: 'debt' },
  // Set asides, and wallet money for a bill that is not finished yet.
  deposits: { name: 'Customer deposits', kind: 'debt' },
  tax: { name: 'Tax to pay', kind: 'debt' },
  owner: { name: 'Owner money', kind: 'own' },
  sales: { name: 'Sales', kind: 'income' },
  returns: { name: 'Returns', kind: 'income' },
  fees: { name: 'Other income', kind: 'income' },
  cost: { name: 'Cost of clothes sold', kind: 'cost' },
  loss: { name: 'Lost or damaged stock', kind: 'cost' },
  rounding: { name: 'Cash rounding', kind: 'cost' },
  difference: { name: 'Cash count difference', kind: 'cost' },
  rent: { name: 'Rent', kind: 'cost' },
  wages: { name: 'Wages', kind: 'cost' },
  power: { name: 'Electricity and internet', kind: 'cost' },
  transport: { name: 'Transport', kind: 'cost' },
  packing: { name: 'Bags and packing', kind: 'cost' },
  bankfees: { name: 'Bank and wallet fees', kind: 'cost' },
  marketing: { name: 'Marketing', kind: 'cost' },
  other: { name: 'Other costs', kind: 'cost' },
};

export const EXPENSES = ['rent', 'wages', 'power', 'transport', 'packing', 'bankfees', 'marketing', 'other'];
export const POCKETS = ['cash', 'kbz', 'wave', 'card', 'bank'];

// Turns { cash: 5000, sales: -5000 } into a list, leaving out the zeros.
export function entries(amounts) {
  return Object.entries(amounts)
    .filter(([, amount]) => amount !== 0)
    .map(([account, amount]) => ({ account, amount }));
}

// The last gate before a record is saved. If this fails, there is a bug, and nothing is written.
export function checkBalance(record) {
  const { entries: lines = [], moves = [] } = record;
  for (const { account, amount } of lines) {
    if (!ACCOUNTS[account]) throw new Error(`Unknown account: ${account}`);
    if (!Number.isSafeInteger(amount)) throw new Error(`Not a whole amount: ${amount}`);
  }
  if (sum(lines, (l) => l.amount) !== 0) throw new Error('The money entries do not add up to zero.');
  const stockMoney = sum(lines.filter((l) => l.account === 'stock'), (l) => l.amount);
  if (stockMoney !== sum(moves, (m) => m.value)) throw new Error('Stock and money do not agree.');
}

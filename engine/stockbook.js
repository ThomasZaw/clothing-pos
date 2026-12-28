import { stockOf } from './state.js';

// What some pieces cost us, at average cost. The last piece takes all the value that is left.
export const costOf = ({ all, value }, qty) => (qty === all ? value : Math.round((value * qty) / all));

// Works out stock moves before anything is saved, so one record can sell and take back the same shirt.
// Pieces are valued at average cost. Damaged pieces are still counted, but they are worth nothing.
export function openBook(shop) {
  const pages = new Map();
  const moves = [];

  const page = (variant) => {
    if (!pages.has(variant)) pages.set(variant, { ...stockOf(shop, variant) });
    return pages.get(variant);
  };

  function write(variant, place, qty, value, why) {
    const stock = page(variant);
    stock[place] += qty;
    if (place !== 'bad') stock.all += qty;
    stock.value += value;
    moves.push({ variant, place, qty, value, ...(why && { why }) });
  }

  return {
    moves,
    left: (variant, place) => page(variant)[place],
    // why is for the history of a piece: new, found or back.
    put: (variant, place, qty, value, why) => write(variant, place, qty, value, why),

    take(variant, place, qty) {
      if (page(variant)[place] < qty) throw new Error(`Not enough of ${variant} in ${place}`);
      const cost = costOf(page(variant), qty);
      write(variant, place, -qty, -cost);
      return cost;
    },

    // Shop floor first, then the storeroom. The cost is worked out once, so the room never changes it.
    sell(variant, qty) {
      const cost = costOf(page(variant), qty);
      const fromFloor = Math.min(qty, page(variant).shop);
      if (qty - fromFloor > page(variant).store) throw new Error(`Not enough of ${variant}`);
      const first = fromFloor === qty ? cost : Math.floor((cost * fromFloor) / qty);
      if (fromFloor) write(variant, 'shop', -fromFloor, -first);
      if (qty > fromFloor) write(variant, 'store', fromFloor - qty, first - cost);
      return cost;
    },

    shift(variant, from, to, qty) {
      write(variant, from, -qty, 0);
      write(variant, to, qty, 0);
    },
  };
}

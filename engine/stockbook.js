import { stockOf } from './state.js';

// Works out stock moves before anything is saved, so one record can sell and take back the same shirt.
// Pieces are valued at average cost. Damaged pieces are still counted, but they are worth nothing.
export function openBook(shop) {
  const pages = new Map();
  const moves = [];

  const page = (variant) => {
    if (!pages.has(variant)) pages.set(variant, { ...stockOf(shop, variant) });
    return pages.get(variant);
  };

  function write(variant, place, qty, value) {
    const stock = page(variant);
    stock[place] += qty;
    if (place !== 'bad') stock.all += qty;
    stock.value += value;
    moves.push({ variant, place, qty, value });
  }

  return {
    moves,
    left: (variant, place) => page(variant)[place],
    put: (variant, place, qty, value) => write(variant, place, qty, value),

    // Returns what the pieces cost us. The last piece takes all the value that is left.
    take(variant, place, qty) {
      const { all, value } = page(variant);
      if (page(variant)[place] < qty) throw new Error(`Not enough of ${variant} in ${place}`);
      const cost = qty === all ? value : Math.round((value * qty) / all);
      write(variant, place, -qty, -cost);
      return cost;
    },

    shift(variant, from, to, qty) {
      write(variant, from, -qty, 0);
      write(variant, to, qty, 0);
    },
  };
}

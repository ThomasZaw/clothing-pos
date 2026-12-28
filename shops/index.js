// Five sample shops on one engine. Copy one, change the words and prices, and you have your own.
// items: [garment, name, group, price, cost]. ages: true uses children's sizes.

const EVERY_WAY = ['cash', 'kbz', 'wave', 'card'];
// refunds: 'money' or 'exchange'. The receipt prints the return rule from it, so thanks is only for a kind word.
const common = { tax: 0, cashStep: 50, ways: EVERY_WAY, discountLimit: 10, refunds: 'money', exchangeDays: 7, lowAt: 2 };

export const SHOPS = {
  'hnin-lane': {
    about: 'A quiet boutique. The bill is a real paper receipt.',
    settings: {
      ...common,
      name: 'Hnin Lane',
      letters: 'HL',
      look: 'paper',
      address: '14 Bo Yar Nyunt Street, Dagon, Yangon',
      phone: '09 770 001 414',
      thanks: 'Please leave the tag on until you are sure.',
      levels: [
        { name: 'Linen', from: 500000, percent: 5 },
        { name: 'Silk', from: 1500000, percent: 10 },
      ],
    },
    items: [
      ['eingyi', 'Yinphone blouse', 'Tops', 48000, 24500],
      ['shirt', 'Linen shirt', 'Tops', 38000, 19800],
      ['yinzi', 'Long sleeve blouse', 'Tops', 52000, 27000],
      ['taikpon', 'Taikpon jacket', 'Tops', 68000, 36000],
      ['dress', 'Day dress', 'Dresses', 58000, 29500],
      ['htamein', 'Silk htamein', 'Longyi', 65000, 34000],
      ['acheik', 'Acheik longyi', 'Longyi', 85000, 47000],
      ['trousers', 'Wide trousers', 'Trousers', 45000, 22500],
      ['scarf', 'Cotton scarf', 'Extras', 15000, 6800],
      ['bag', 'Shan bag', 'Extras', 18000, 8500],
      ['slippers', 'Velvet slippers', 'Extras', 22000, 10500],
    ],
  },

  'street-19': {
    about: 'Street wear. Big pieces on a dark rail, the bill along the bottom.',
    settings: {
      ...common,
      name: 'Street 19',
      letters: 'S19',
      look: 'rail',
      address: '19th Street, Latha, Yangon',
      phone: '09 770 001 919',
      thanks: 'Worn once is yours forever.',
      levels: [{ name: 'Regular', from: 400000, percent: 5 }],
    },
    items: [
      ['hoodie', 'Heavy hoodie', 'Hoodies', 62000, 31000],
      ['tee', 'Box tee', 'Tees', 24000, 9800],
      ['jeans', 'Straight jeans', 'Bottoms', 56000, 27500],
      ['polo', 'Club polo', 'Tees', 32000, 14500],
      ['trousers', 'Wide pants', 'Bottoms', 48000, 23000],
      ['taikpon', 'Work jacket', 'Jackets', 74000, 38000],
      ['cap', 'Six panel cap', 'Extras', 19000, 7600],
      ['shirt', 'Over shirt', 'Jackets', 44000, 21000],
    ],
  },

  'little-tamarind': {
    about: 'Clothes for children. Large tiles for busy hands.',
    settings: {
      ...common,
      name: 'Little Tamarind',
      letters: 'LT',
      look: 'tiles',
      address: '7 Inya Road, Kamayut, Yangon',
      phone: '09 770 001 777',
      thanks: 'They grow fast. See you soon.',
      exchangeDays: 14,
      levels: [{ name: 'Family', from: 300000, percent: 8 }],
    },
    ages: true,
    items: [
      ['kidtee', 'Everyday tee', 'Tees', 12000, 4800],
      ['polo', 'School polo', 'Tees', 16000, 7200],
      ['dress', 'Twirl dress', 'Dresses', 26000, 12500],
      ['hoodie', 'Rainy day hoodie', 'Warm', 29000, 14000],
      ['jeans', 'Climbing jeans', 'Bottoms', 25000, 11800],
      ['shirt', 'Festival shirt', 'Tees', 22000, 10400],
      ['cap', 'Sun cap', 'Extras', 9500, 3600],
      ['scarf', 'Soft scarf', 'Warm', 9000, 3500],
    ],
  },

  'shwe-acheik': {
    about: 'A silk house. One piece at a time, shown the way staff show it.',
    settings: {
      ...common,
      name: 'Shwe Acheik House',
      letters: 'SA',
      look: 'cloth',
      address: '82nd Street, Chan Aye Thar Zan, Mandalay',
      phone: '09 770 001 082',
      thanks: 'Woven by hand. Keep it dry and out of the sun.',
      levels: [
        { name: 'Friend of the house', from: 1000000, percent: 5 },
        { name: 'Wedding family', from: 3000000, percent: 12 },
      ],
    },
    items: [
      ['acheik', 'Acheik longyi, hand woven', 'Silk', 285000, 168000],
      ['htamein', 'Luntaya htamein', 'Silk', 240000, 139000],
      ['paso', 'Gold check paso', 'Paso', 96000, 52000],
      ['eingyi', 'Yinphone blouse', 'Blouses', 78000, 39000],
      ['yinzi', 'Long sleeve blouse', 'Blouses', 84000, 43000],
      ['taikpon', 'Taikpon jacket', 'Jackets', 120000, 64000],
      ['scarf', 'Silk scarf', 'Extras', 45000, 21000],
      ['bag', 'Shan bag', 'Extras', 28000, 13500],
      ['slippers', 'Velvet slippers', 'Extras', 32000, 15500],
    ],
  },

  'depot-48': {
    about: 'A fast outlet counter. Scan, type, pay. No mouse needed.',
    settings: {
      ...common,
      name: 'Depot 48',
      letters: 'D48',
      look: 'scan',
      address: 'Hall 3, Aung Mingalar Road, Mingaladon, Yangon',
      phone: '09 770 001 048',
      thanks: 'Thank you. Keep this paper.',
      refunds: 'exchange',
      exchangeDays: 3,
      tax: 5,
      levels: [{ name: 'Trade', from: 2000000, percent: 7 }],
    },
    items: [
      ['tee', 'Basic tee', 'Tees', 9500, 4900],
      ['polo', 'Basic polo', 'Tees', 14500, 7800],
      ['kidtee', 'Kids tee', 'Tees', 6500, 3100],
      ['hoodie', 'Fleece hoodie', 'Warm', 28000, 15500],
      ['jeans', 'Basic jeans', 'Bottoms', 24000, 13200],
      ['trousers', 'Wide trousers', 'Bottoms', 19500, 10400],
      ['dress', 'Jersey dress', 'Dresses', 21000, 11200],
      ['shirt', 'Office shirt', 'Tops', 17500, 9100],
      ['cap', 'Cotton cap', 'Extras', 7500, 3200],
      ['scarf', 'Light scarf', 'Extras', 6000, 2600],
    ],
  },
};

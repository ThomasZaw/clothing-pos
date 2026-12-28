// The clothes in our sample shops. Each colour has its own photo: photos/<garment>-<colour>.webp

export const COLOURS = {
  black: ['Black', '#26262a'],
  blue: ['Blue', '#4b77a8'],
  camel: ['Camel', '#b98f62'],
  coral: ['Coral', '#de6a58'],
  cream: ['Cream', '#e2d6be'],
  forest: ['Forest', '#2c4a3c'],
  gold: ['Gold check', '#b28a2e'],
  green: ['Green', '#1e7466'],
  grey: ['Grey', '#6d7784'],
  indigo: ['Indigo', '#2b4468'],
  ivory: ['Ivory', '#e8dec8'],
  jade: ['Jade', '#1c7060'],
  magenta: ['Magenta', '#8c1c50'],
  maroon: ['Maroon', '#7a2434'],
  mint: ['Mint', '#8ec4ac'],
  navy: ['Navy', '#26304f'],
  ochre: ['Ochre', '#cc963c'],
  olive: ['Olive', '#707452'],
  pink: ['Pink', '#d99aa4'],
  plum: ['Plum', '#6f4488'],
  red: ['Red', '#a8202c'],
  rose: ['Rose', '#c46e7a'],
  sage: ['Sage', '#86947a'],
  sand: ['Sand', '#d8ccb8'],
  sky: ['Sky', '#9eb8cc'],
  stone: ['Light wash', '#96a5b4'],
  teal: ['Teal', '#1e6068'],
  white: ['White', '#e8e6e0'],
  wine: ['Wine', '#6a1426'],
  yellow: ['Yellow', '#e2b03e'],
};

const LETTERS = ['S', 'M', 'L', 'XL'];
const WAIST = ['28', '30', '32', '34', '36'];
const AGES = ['2-3', '4-5', '6-7', '8-9'];
const ONE = ['One size'];

export const GARMENTS = {
  acheik: { colours: ['magenta'], sizes: ONE },
  bag: { colours: ['red'], sizes: ONE },
  cap: { colours: ['olive'], sizes: ONE },
  dress: { colours: ['plum', 'black', 'rose'], sizes: LETTERS },
  eingyi: { colours: ['red', 'jade', 'ivory'], sizes: LETTERS },
  hoodie: { colours: ['grey', 'black', 'forest'], sizes: LETTERS },
  htamein: { colours: ['green'], sizes: ONE },
  jeans: { colours: ['indigo', 'black', 'stone'], sizes: WAIST },
  kidtee: { colours: ['yellow', 'coral', 'mint'], sizes: AGES },
  paso: { colours: ['gold'], sizes: ONE },
  polo: { colours: ['navy', 'cream', 'maroon'], sizes: LETTERS },
  scarf: { colours: ['pink', 'ochre'], sizes: ONE },
  shirt: { colours: ['sand', 'sky', 'olive'], sizes: LETTERS },
  slippers: { colours: ['wine'], sizes: ['36', '37', '38', '39', '40'] },
  taikpon: { colours: ['black', 'cream'], sizes: LETTERS },
  tee: { colours: ['white', 'black', 'blue', 'sage'], sizes: LETTERS },
  trousers: { colours: ['black', 'camel'], sizes: LETTERS },
  yinzi: { colours: ['maroon', 'teal'], sizes: LETTERS },
};
export const photoOf = (garment, colour) => `photos/${garment}-${colour}.webp`;

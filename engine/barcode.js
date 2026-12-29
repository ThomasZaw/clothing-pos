// Code 128, set B. Each letter is six bars and spaces, written as their widths.
const WIDTHS =
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 ' +
  '122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 ' +
  '322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 ' +
  '112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 ' +
  '331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
  '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 ' +
  '124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 ' +
  '411311 113141 114131 311141 411131 211412 211214 211232 2331112';
const PATTERNS = WIDTHS.split(' ');
const START = 104;
const END = 106;

export const isBarcode = (text) => typeof text === 'string' && /^[ -~]+$/.test(text);

export function barcodeWidths(text) {
  if (!isBarcode(text)) throw new Error('A barcode can only hold plain letters, numbers and signs from an English keyboard.');
  const values = [...text].map((letter) => letter.charCodeAt(0) - 32);
  const check = values.reduce((total, value, i) => total + value * (i + 1), START) % 103;
  return [START, ...values, check, END].map((value) => PATTERNS[value]).join('');
}

// One path for the whole barcode. Bars and spaces take turns, starting with a bar.
export function barcodePath(text, height = 40) {
  let x = 0;
  let path = '';
  [...barcodeWidths(text)].forEach((digit, i) => {
    const width = Number(digit);
    if (i % 2 === 0) path += `M${x} 0h${width}v${height}h-${width}z`;
    x += width;
  });
  return { path, width: x };
}

// QA-626 / B-P01: Code 128 for lab tube labels (Parnia, 24 Dec: "Sample tubes: Code 128").
// No library: the 107 symbol patterns are the standard bar / space widths (bar first).

const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232',
] as const;
const STOP = '2331112';
const START_B = 104;
const START_C = 105;
/** Quiet zone on each side, in modules (the standard asks for at least 10). */
export const CODE128_QUIET_ZONE = 10;

/** Exposed for tests: every symbol is 11 modules wide. */
export const CODE128_PATTERNS: readonly string[] = PATTERNS;

/**
 * The symbol values for a text: set C (two digits per symbol) for an even run of digits, which
 * keeps tube labels short; set B for anything else in printable ASCII.
 */
export const code128Values = (text: string): number[] => {
  if (!text) throw new Error('Code 128 needs some text.');
  if (/^\d+$/.test(text) && text.length % 2 === 0) {
    const values = [START_C];
    for (let i = 0; i < text.length; i += 2) values.push(Number(text.slice(i, i + 2)));
    return values;
  }
  if (!/^[\x20-\x7e]+$/.test(text)) throw new Error('Code 128 set B takes printable ASCII only.');
  return [START_B, ...Array.from(text, (char) => char.charCodeAt(0) - 32)];
};

/** Bar and space widths, bar first, start to stop with the check symbol, without quiet zones. */
export const code128Widths = (text: string): number[] => {
  const values = code128Values(text);
  const checksum = values.reduce((sum, value, index) => sum + value * (index === 0 ? 1 : index), 0) % 103;
  const pattern = [...values, checksum].map((value) => PATTERNS[value]).join('') + STOP;
  return Array.from(pattern, Number);
};

/** A Code 128 barcode as an SVG string (black bars, white background, with quiet zones). */
export const code128Svg = (text: string, options: { moduleWidth?: number; height?: number } = {}): string => {
  const moduleWidth = options.moduleWidth ?? 2;
  const height = options.height ?? 60;
  const widths = code128Widths(text);
  const totalModules = widths.reduce((sum, width) => sum + width, 0) + CODE128_QUIET_ZONE * 2;
  let x = CODE128_QUIET_ZONE;
  const bars: string[] = [];
  widths.forEach((width, index) => {
    if (index % 2 === 0) {
      bars.push(`<rect x="${x * moduleWidth}" y="0" width="${width * moduleWidth}" height="${height}"/>`);
    }
    x += width;
  });
  const svgWidth = totalModules * moduleWidth;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${height}" viewBox="0 0 ${svgWidth} ${height}" shape-rendering="crispEdges">` +
    `<rect width="100%" height="100%" fill="#fff"/><g fill="#000">${bars.join('')}</g></svg>`
  );
};

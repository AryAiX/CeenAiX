import { normalizeScanInput, SCANNER_TEST_CODE } from './scan-codes';

// QA-649 / B-P01 part 2: the codes printed on medicine packs (Parnia, 24 Dec).
//
// * GS1 DataMatrix: the product number (GTIN), and usually batch, expiry date and serial number.
// * EAN-13 (also EAN-8 and the 14-digit GTIN): the product number only; batch and expiry are typed.
//
// In a GS1 code every field starts with a number (01 product, 17 expiry, 10 batch, 21 serial). Batch and
// serial have no fixed length and end with an invisible separator (GS, ASCII 29). A scanner in keyboard
// mode can lose it, and then "10ABC21999" can't be split safely: we say so instead of guessing.

const GS = String.fromCharCode(29);

export interface PackCode {
  /** The product number as 14 digits, check digit verified. */
  gtin: string;
  batch: string | null;
  /** YYYY-MM-DD */
  expiryDate: string | null;
  serial: string | null;
  /** The scanner lost the separator, so batch and serial (and what may follow) are left empty. */
  separatorLost: boolean;
}

export type PackScanResult =
  | { ok: true; pack: PackCode }
  | { ok: false; reason: 'empty' | 'format' | 'checkDigit' | 'keyboard' | 'testCode' };

/** The code on the scanner set-up panel. GS1 keeps this product number for examples. */
export const TEST_PACK = { gtin: '09506000134352', batch: 'TEST', serial: '12345' } as const;

/** GS1 check digit: weights 3 and 1 from the right. */
const hasValidGs1CheckDigit = (digits: string): boolean =>
  /^\d+$/.test(digits) &&
  /[1-9]/.test(digits) &&
  [...digits].reverse().reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 1 ? 3 : 1), 0) % 10 === 0;

const FIXED_LENGTH: Record<string, number> = { '00': 18, '01': 14, '02': 14, '11': 6, '12': 6, '13': 6, '15': 6, '16': 6, '17': 6, '20': 2 };
const VARIABLE_LENGTH: Record<string, number> = {
  '10': 20, '21': 20, '22': 20, '30': 8, '37': 8,
  '240': 30, '241': 30, '250': 30, '251': 30,
  // National medicine numbers.
  '710': 20, '711': 20, '712': 20, '713': 20, '714': 20, '715': 20, '716': 20,
};

/** "YYMMDD" to a date; day 00 means the last day of the month. Null when it isn't a real date. */
const gs1Date = (value: string): string | null => {
  if (!/^\d{6}$/.test(value)) return null;
  const year = 2000 + Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  if (month < 1 || month > 12) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Number(value.slice(4, 6)) || lastDay;
  if (day > lastDay) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

/** Could another field be hidden in this value, because the separator before it was lost? */
const mayHideAField = (value: string): boolean => /^.+(21.|10.|17\d{6})/.test(value);

const parseGs1 = (text: string): PackScanResult => {
  const fields = new Map<string, string>();
  const hasSeparator = text.includes(GS);
  let rest = text;
  let separatorLost = false;
  while (rest) {
    if (rest[0] === GS) {
      rest = rest.slice(1);
      continue;
    }
    const fixed = rest.slice(0, 2);
    if (fixed in FIXED_LENGTH) {
      const end = 2 + FIXED_LENGTH[fixed];
      if (rest.length < end) return { ok: false, reason: 'format' };
      fields.set(fixed, rest.slice(2, end));
      rest = rest.slice(end);
      continue;
    }
    const id = [2, 3].map((length) => rest.slice(0, length)).find((candidate) => candidate in VARIABLE_LENGTH);
    if (!id) return { ok: false, reason: 'format' };
    const end = rest.indexOf(GS, id.length);
    const value = rest.slice(id.length, end === -1 ? undefined : end);
    if (!value) return { ok: false, reason: 'format' };
    if (value.length > VARIABLE_LENGTH[id] || (!hasSeparator && mayHideAField(value))) {
      separatorLost = true;
      break;
    }
    fields.set(id, value);
    rest = end === -1 ? '' : rest.slice(end + 1);
  }

  const gtin = fields.get('01') ?? '';
  if (!hasValidGs1CheckDigit(gtin)) return { ok: false, reason: gtin ? 'checkDigit' : 'format' };
  const expiry = fields.get('17');
  const expiryDate = expiry === undefined ? null : gs1Date(expiry);
  if (expiry !== undefined && !expiryDate) return { ok: false, reason: 'format' };
  return {
    ok: true,
    pack: { gtin, batch: fields.get('10') ?? null, expiryDate, serial: fields.get('21') ?? null, separatorLost },
  };
};

/** Reads what a scanner, the camera or a person entered from a medicine pack. */
export const parsePackCode = (raw: string): PackScanResult => {
  // The separator as scanners type it: GS itself, a "|" some are set to, or what Windows makes of Alt+29.
  const text = raw
    .replace(/[|\u2194\u241d]/g, GS)
    .split(GS)
    .map(normalizeScanInput)
    .filter(Boolean)
    .join(GS);
  if (!text) return { ok: false, reason: 'empty' };
  // An Arabic keyboard layout turns the letters of a batch number into Arabic characters.
  if (/[\u0600-\u06ff]/.test(text)) return { ok: false, reason: 'keyboard' };
  if (text === SCANNER_TEST_CODE) return { ok: false, reason: 'testCode' };
  if (/^(\d{8}|\d{13}|\d{14})$/.test(text)) {
    if (!hasValidGs1CheckDigit(text)) return { ok: false, reason: 'checkDigit' };
    return { ok: true, pack: { gtin: text.padStart(14, '0'), batch: null, expiryDate: null, serial: null, separatorLost: false } };
  }
  return /^\d{2}/.test(text) ? parseGs1(text) : { ok: false, reason: 'format' };
};

/** "Ctrl + ]" is how a scanner in keyboard mode types the separator; a text box ignores it. */
export const isSeparatorKey = (event: { ctrlKey: boolean; key: string; code: string }): boolean =>
  event.ctrlKey && (event.key === ']' || event.key === GS || event.code === 'BracketRight');

export const PACK_SEPARATOR = GS;

const TEST_MATRIX = [
  '1010101010101010101010', '1100111101010001001101', '1000101001000110100110', '1011111100010000000111',
  '1110110001011101010000', '1000010110010001110011', '1001010001100101001100', '1011000001010101000111',
  '1110101110101011010100', '1100111011111011000001', '1110100001110000010110', '1110010011101010010001',
  '1110111101110001001010', '1100111000111100000011', '1011001011011001001100', '1000000101100010001101',
  '1001110011010000110100', '1100110010110110101101', '1000001101101100010010', '1001111100100001010111',
  '1001001001101010010110', '1111111111111111111111',
];

/** The test pack's GS1 DataMatrix (with a separator inside) as an SVG, with a quiet zone. */
export const testPackSvg = (moduleSize = 4): string => {
  const quiet = 3;
  const total = (TEST_MATRIX.length + quiet * 2) * moduleSize;
  const cells = TEST_MATRIX.flatMap((row, y) =>
    [...row].map((cell, x) =>
      cell === '1'
        ? `<rect x="${(x + quiet) * moduleSize}" y="${(y + quiet) * moduleSize}" width="${moduleSize}" height="${moduleSize}"/>`
        : ''
    )
  );
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${total}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">` +
    `<rect width="100%" height="100%" fill="#fff"/><g fill="#000">${cells.join('')}</g></svg>`
  );
};

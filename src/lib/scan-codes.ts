// QA-626 / B-P01: our own scan codes (Parnia, 24 Dec). "Our codes hold only an ID and check digit."
//
// * Digits only, so a keyboard-mode (HID) scanner types the same thing whatever keyboard layout
//   the computer uses (an Arabic layout turns letters into Arabic characters, never digits).
// * The first digit says what the code is; the last digit is a Luhn check digit, verified on every
//   scan and every typed code.
//     1 + order date (8) + order number (6)      a lab order with a code like LAB-20260407-002847
//     3 + order code number (10)                 a lab order with a short code like LAB-1A2B3C4D
//     2 + prescription id (39)                   a prescription (its id as a number), printed as QR
//     9 + 1234567890                             the test code on the scanner set-up page
// * Nothing else is in the code: no name, test or medicine. A scan only finds what the user's own
//   list already shows.

export type ScanKind = 'lab-order' | 'prescription';

export type ScanResult =
  | { ok: true; kind: 'lab-order'; code: string }
  | { ok: true; kind: 'test'; code: string }
  | { ok: true; kind: 'prescription'; prescriptionId: string; code: string }
  | { ok: false; reason: 'empty' | 'format' | 'checkDigit' | 'unknown' };

/** The code printed on the scanner set-up page to try a scanner. */
export const SCANNER_TEST_CODE = '912345678904';

/** Luhn check digit for a string of digits. */
export const luhnCheckDigit = (digits: string): string => {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let value = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
  }
  return String((10 - (sum % 10)) % 10);
};

export const isLuhnValid = (code: string): boolean =>
  /^\d{2,}$/.test(code) && luhnCheckDigit(code.slice(0, -1)) === code.slice(-1);

const withCheckDigit = (body: string) => body + luhnCheckDigit(body);

/** The scan code for a lab order code, or null when the code has another shape. */
export const labOrderScanCode = (orderCode: string | null | undefined): string | null => {
  const code = (orderCode ?? '').trim().toUpperCase();
  const dated = /^LAB-(\d{8})-(\d{1,6})$/.exec(code);
  if (dated) return withCheckDigit(`1${dated[1]}${dated[2].padStart(6, '0')}`);
  const short = /^LAB-([0-9A-F]{8})$/.exec(code);
  if (short) return withCheckDigit(`3${BigInt(`0x${short[1]}`).toString(10).padStart(10, '0')}`);
  return null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The scan code (for a QR code) of a prescription id, or null when it isn't a UUID. */
export const prescriptionScanCode = (prescriptionId: string | null | undefined): string | null => {
  const id = (prescriptionId ?? '').trim();
  if (!UUID.test(id)) return null;
  const number = BigInt(`0x${id.replace(/-/g, '')}`).toString(10).padStart(39, '0');
  return withCheckDigit(`2${number}`);
};

const prescriptionIdFromNumber = (number: string): string | null => {
  const value = BigInt(number);
  if (value >= BigInt(2) ** BigInt(128)) return null;
  const hex = value.toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const ARABIC_DIGITS = /[\u0660-\u0669\u06f0-\u06f9]/g;

/**
 * What a scanner or a person typed, cleaned: Arabic-Indic digits become 0-9, spaces and the
 * Enter / Tab a scanner adds are dropped, and a symbology prefix (like "]C0") is removed.
 */
export const normalizeScanInput = (raw: string): string =>
  raw
    .replace(ARABIC_DIGITS, (char) => {
      const code = char.charCodeAt(0);
      return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
    })
    .split('')
    .filter((char) => char.charCodeAt(0) > 31 && char !== '\u200e' && char !== '\u200f')
    .join('')
    .replace(/\s/g, '')
    .replace(/^\][A-Za-z][0-9A-Za-z]/, '');

/** Reads a scanned or typed code. The check digit is always verified. */
export const parseScanCode = (raw: string): ScanResult => {
  const code = normalizeScanInput(raw);
  if (!code) return { ok: false, reason: 'empty' };
  if (!/^\d+$/.test(code)) return { ok: false, reason: 'format' };
  const kind = code[0];
  const expectedLength = kind === '1' ? 16 : kind === '3' || kind === '9' ? 12 : kind === '2' ? 41 : null;
  if (expectedLength === null) return { ok: false, reason: 'unknown' };
  if (code.length !== expectedLength) return { ok: false, reason: 'format' };
  if (!isLuhnValid(code)) return { ok: false, reason: 'checkDigit' };
  if (kind === '2') {
    const prescriptionId = prescriptionIdFromNumber(code.slice(1, -1));
    return prescriptionId ? { ok: true, kind: 'prescription', prescriptionId, code } : { ok: false, reason: 'format' };
  }
  if (kind === '9') return code === SCANNER_TEST_CODE ? { ok: true, kind: 'test', code } : { ok: false, reason: 'unknown' };
  return { ok: true, kind: 'lab-order', code };
};

/** "1202 6040 7002 8471": the scan code in groups of four, for people to read and type. */
export const formatScanCodeForReading = (code: string): string => code.replace(/(\d{4})(?=\d)/g, '$1 ');

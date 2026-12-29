import { describe, expect, it } from 'vitest';
import { isSeparatorKey, parsePackCode, TEST_PACK } from './pack-codes';
import { SCANNER_TEST_CODE } from './scan-codes';

const GS = String.fromCharCode(29);
// GS1's own example product number, never a real medicine.
const GTIN = TEST_PACK.gtin;
const pack = (raw: string) => {
  const result = parsePackCode(raw);
  return result.ok ? result.pack : result.reason;
};
const full = { gtin: GTIN, batch: 'AB-12', expiryDate: '2028-09-30', serial: 'S1021', separatorLost: false };

describe('Medicine pack codes (QA-649, B-P01 part 2)', () => {
  it('reads product, expiry, batch and serial from a GS1 code, in any order', () => {
    expect(pack(`01${GTIN}17280930` + `10AB-12${GS}21S1021`)).toEqual(full);
    expect(pack(`]d2${GS}01${GTIN}21S1021${GS}17280930` + `10AB-12\r`)).toEqual(full);
    expect(pack(`01${GTIN}21S1021${GS}10AB-12${GS}17280930${GS}7101234567`)).toEqual(full);
  });

  it('knows the other ways a scanner types the separator', () => {
    expect(pack(`01${GTIN}17280930` + `10AB-12|21S1021`)).toEqual(full);
    expect(pack(`01${GTIN}17280930` + `10AB-12\u219421S1021`)).toEqual(full);
    expect(isSeparatorKey({ ctrlKey: true, key: ']', code: 'BracketRight' })).toBe(true);
    expect(isSeparatorKey({ ctrlKey: false, key: ']', code: 'BracketRight' })).toBe(false);
  });

  it('never guesses the batch when the separator was lost', () => {
    // Without a separator this is batch "AB-12" + serial "S1021", or batch "AB-1221S1021".
    expect(pack(`01${GTIN}17280930` + `10AB-1221S1021`)).toEqual({ ...full, batch: null, serial: null, separatorLost: true });
    expect(pack(`01${GTIN}21S10` + `21172809301` + `0AB-12`)).toEqual({
      gtin: GTIN, batch: null, expiryDate: null, serial: null, separatorLost: true,
    });
    // One batch at the end needs no separator.
    expect(pack(`01${GTIN}17280930` + `10AB-12`)).toEqual({ ...full, serial: null });
  });

  it('day 00 is the last day of the month; an impossible date is refused', () => {
    expect(pack(`01${GTIN}17280200`)).toMatchObject({ expiryDate: '2028-02-29' });
    expect(pack(`01${GTIN}17270200`)).toMatchObject({ expiryDate: '2027-02-28' });
    expect(pack(`01${GTIN}17271301`)).toBe('format');
    expect(pack(`01${GTIN}17270230`)).toBe('format');
  });

  it('reads a plain barcode or a typed number as the product only, with Arabic digits too', () => {
    const product = { gtin: GTIN, batch: null, expiryDate: null, serial: null, separatorLost: false };
    expect(pack('9506000134352')).toEqual(product);
    expect(pack('٩٥٠٦٠٠٠١٣٤٣٥٢')).toEqual(product);
    expect(pack(GTIN)).toEqual(product);
    expect(pack(']E09506000134352')).toEqual(product);
  });

  it('always checks the check digit', () => {
    expect(pack('9506000134353')).toBe('checkDigit');
    expect(pack(`0109506000134353` + `17280930`)).toBe('checkDigit');
    expect(pack('0000000000000')).toBe('checkDigit');
  });

  it('says what is wrong with other codes', () => {
    expect(pack('  ')).toBe('empty');
    expect(pack(GS)).toBe('empty');
    expect(pack('https://example.test')).toBe('format');
    expect(pack('10AB-12')).toBe('format');
    expect(pack(`01${GTIN}99X`)).toBe('format');
    expect(pack(SCANNER_TEST_CODE)).toBe('testCode');
    expect(pack(`01${GTIN}17280930` + `10شلا12`)).toBe('keyboard');
  });
});

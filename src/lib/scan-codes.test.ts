import { describe, expect, it } from 'vitest';
import {
  formatScanCodeForReading,
  isLuhnValid,
  labOrderScanCode,
  luhnCheckDigit,
  normalizeScanInput,
  parseScanCode,
  prescriptionScanCode,
  SCANNER_TEST_CODE,
} from './scan-codes';

describe('scan codes (QA-626, B-P01)', () => {
  it('uses the standard Luhn check digit', () => {
    expect(luhnCheckDigit('7992739871')).toBe('3');
    expect(isLuhnValid('79927398713')).toBe(true);
    expect(isLuhnValid('79927398710')).toBe(false);
    expect(isLuhnValid(SCANNER_TEST_CODE)).toBe(true);
  });

  it('turns lab order codes into digits-only codes with a check digit', () => {
    expect(labOrderScanCode('LAB-20260407-002847')).toBe('1202604070028470');
    expect(labOrderScanCode('lab-20261206-0001')).toBe('1202612060000011');
    expect(labOrderScanCode('LAB-1A2B3C4D')).toBe('304390411011');
    expect(labOrderScanCode('LAB-2026-ABC')).toBeNull();
    expect(labOrderScanCode(null)).toBeNull();
  });

  it('reads back a lab code and refuses a wrong check digit', () => {
    expect(parseScanCode('1202604070028470')).toEqual({ ok: true, kind: 'lab-order', code: '1202604070028470' });
    expect(parseScanCode('1202604070028471')).toEqual({ ok: false, reason: 'checkDigit' });
    // Two digits swapped.
    expect(parseScanCode('1202604070028740')).toEqual({ ok: false, reason: 'checkDigit' });
  });

  it('carries a prescription id there and back, digits only', () => {
    const id = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
    const code = prescriptionScanCode(id);
    expect(code).toMatch(/^2\d{40}$/);
    expect(parseScanCode(code ?? '')).toEqual({ ok: true, kind: 'prescription', prescriptionId: id, code });
    expect(prescriptionScanCode('RX-20260407-1042')).toBeNull();
  });

  it('cleans what a scanner or a person typed', () => {
    // Arabic-Indic digits, spaces, Enter, a symbology prefix and direction marks.
    expect(normalizeScanInput('١٢٠٢ ٦٠٤٠\n')).toBe('12026040');
    expect(normalizeScanInput(']C01202604070028470\r')).toBe('1202604070028470');
    expect(normalizeScanInput('\u200e1202 6040 7002 8470\t')).toBe('1202604070028470');
    expect(parseScanCode('١٢٠٢٦٠٤٠٧٠٠٢٨٤٧٠')).toMatchObject({ ok: true, kind: 'lab-order' });
  });

  it('says why a code is refused', () => {
    expect(parseScanCode('   ')).toEqual({ ok: false, reason: 'empty' });
    // Letters, as an Arabic keyboard layout would turn them, or a medicine pack's EAN-13.
    expect(parseScanCode('LAB-20260407-002847')).toEqual({ ok: false, reason: 'format' });
    expect(parseScanCode('شلاب')).toEqual({ ok: false, reason: 'format' });
    expect(parseScanCode('5012345678900')).toEqual({ ok: false, reason: 'unknown' });
    expect(parseScanCode('12026040700284')).toEqual({ ok: false, reason: 'format' });
    expect(parseScanCode(SCANNER_TEST_CODE)).toEqual({ ok: true, kind: 'test', code: SCANNER_TEST_CODE });
  });

  it('groups the digits in fours for people to read', () => {
    expect(formatScanCodeForReading('1202604070028470')).toBe('1202 6040 7002 8470');
    expect(formatScanCodeForReading(SCANNER_TEST_CODE)).toBe('9123 4567 8904');
  });
});

import { describe, expect, it } from 'vitest';
import { formatLocaleGrouped, formatLocaleNumberText } from './i18n-ui';

describe('formatLocaleNumberText', () => {
  it('leaves English text as it is', () => {
    expect(formatLocaleNumberText('8:00', 'en')).toBe('8:00');
    expect(formatLocaleNumberText('12,500.50', 'en')).toBe('12,500.50');
  });

  it('uses Eastern Arabic-Indic digits and separators in Arabic', () => {
    expect(formatLocaleNumberText('8:00', 'ar')).toBe('٨:٠٠');
    expect(formatLocaleNumberText('6.8', 'ar')).toBe('٦٫٨');
    expect(formatLocaleNumberText('12,500', 'ar')).toBe('١٢٬٥٠٠');
  });
});

describe('formatLocaleGrouped', () => {
  it('adds thousands separators in both languages', () => {
    expect(formatLocaleGrouped(150000, 'en')).toBe('150,000');
    expect(formatLocaleGrouped(150000, 'ar')).toBe('١٥٠٬٠٠٠');
  });
});

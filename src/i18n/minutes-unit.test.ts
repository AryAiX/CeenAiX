import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../i18n';

describe('Visit length in minutes (QA-578)', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('uses the right English form', async () => {
    await i18n.changeLanguage('en');
    expect(i18n.t('shared.minutesUnit', { count: 1 })).toBe('1 minute');
    expect(i18n.t('shared.minutesUnit', { count: 30 })).toBe('30 minutes');
  });

  it('uses the right Arabic plural form, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    expect(i18n.t('shared.minutesUnit', { count: 1 })).toBe('دقيقة واحدة');
    expect(i18n.t('shared.minutesUnit', { count: 2 })).toBe('دقيقتان');
    expect(i18n.t('shared.minutesUnit', { count: 5 })).toBe('٥ دقائق');
    expect(i18n.t('shared.minutesUnit', { count: 15 })).toBe('١٥ دقيقة');
    expect(i18n.t('shared.minutesUnit', { count: 30 })).toBe('٣٠ دقيقة');
  });
});

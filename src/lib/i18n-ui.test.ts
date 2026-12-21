import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import arExtra from '../locales/ar/extra.json';
import enExtra from '../locales/en/extra.json';
import {
  appointmentStatusLabel,
  formatLocaleGrouped,
  formatLocaleNumberText,
  patientAppointmentStatusLabel,
  patientPreVisitStatusLabel,
  preVisitStatusLabel,
} from './i18n-ui';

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

const lookup = (source: unknown): TFunction =>
  ((key: string) =>
    key.split('.').reduce<unknown>(
      (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
      source
    ) ?? key) as unknown as TFunction;

describe('patientPreVisitStatusLabel', () => {
  it('reads the same in English as the shared status words', () => {
    const t = lookup(enExtra);
    for (const status of ['not_started', 'in_progress', 'completed', 'reviewed']) {
      expect(patientPreVisitStatusLabel(t, status)).toBe(preVisitStatusLabel(t, status));
    }
  });

  it('uses the feminine Arabic words that go with the patient form name', () => {
    const t = lookup(arExtra);
    expect(patientPreVisitStatusLabel(t, 'not_started')).toBe('لم تبدأ');
    expect(patientPreVisitStatusLabel(t, 'completed')).toBe('مكتملة');
  });

  it('falls back to the raw status for an unknown value', () => {
    expect(patientPreVisitStatusLabel(lookup(enExtra), 'archived')).toBe('archived');
  });
});

describe('patientAppointmentStatusLabel', () => {
  it('reads the same in English as the shared status words', () => {
    const t = lookup(enExtra);
    for (const status of ['scheduled', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show']) {
      expect(patientAppointmentStatusLabel(t, status)).toBe(appointmentStatusLabel(t, status));
    }
  });

  it('says a visit is happening now in plain Arabic on patient pages only', () => {
    const t = lookup(arExtra);
    expect(patientAppointmentStatusLabel(t, 'in_progress')).toBe('جارٍ الآن');
    expect(appointmentStatusLabel(t, 'in_progress')).toBe('قيد التنفيذ');
    expect(patientAppointmentStatusLabel(t, 'completed')).toBe(appointmentStatusLabel(t, 'completed'));
  });
});

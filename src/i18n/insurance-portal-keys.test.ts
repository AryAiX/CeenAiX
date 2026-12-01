import { describe, expect, it } from 'vitest';
import arCommon from '../locales/ar/common.json';
import arExtra from '../locales/ar/extra.json';
import arInsurancePage from '../locales/ar/insurancePage.json';
import enCommon from '../locales/en/common.json';
import enExtra from '../locales/en/extra.json';
import enInsurancePage from '../locales/en/insurancePage.json';

/**
 * QA-331: every insurance key the insurance pages use exists in English AND Arabic
 * (plural keys: at least one form; all six Arabic forms are checked by
 * plural-completeness.test.ts). A missing key would show the raw key or English in Arabic.
 */

type Json = Record<string, unknown>;

const flatten = (value: Json, prefix = ''): Map<string, unknown> => {
  const out = new Map<string, unknown>();
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child !== null && typeof child === 'object' && !Array.isArray(child)) {
      for (const [k, v] of flatten(child as Json, path)) out.set(k, v);
    } else {
      out.set(path, child);
    }
  }
  return out;
};

const en = flatten(Object.assign({}, enCommon, enExtra, enInsurancePage) as Json);
const ar = flatten(Object.assign({}, arCommon, arExtra, arInsurancePage) as Json);

const PLURAL_SUFFIXES = ['_zero', '_one', '_two', '_few', '_many', '_other'] as const;
const formsOf = (map: Map<string, unknown>, key: string) =>
  map.has(key) ? [key] : PLURAL_SUFFIXES.map((suffix) => key + suffix).filter((k) => map.has(k));

const sources = import.meta.glob<string>(
  ['../pages/insurance/*.tsx', '../pages/insurance/*.ts', '!../pages/insurance/*.test.ts', '!../pages/insurance/*.test.tsx'],
  { query: '?raw', import: 'default', eager: true }
);

const literalKeys = new Set<string>();
for (const source of Object.values(sources)) {
  for (const match of source.matchAll(/['"`](insurance\.[A-Za-z0-9_.]+[A-Za-z0-9_])['"`]/g)) {
    // Skip prefixes such as 'insurance.chart' that only appear as part of a longer key.
    if (formsOf(en, match[1]).length > 0 || ![...en.keys()].some((k) => k.startsWith(`${match[1]}.`))) {
      literalKeys.add(match[1]);
    }
  }
}

describe('insurance portal translation keys (QA-331)', () => {
  it('finds the keys used by the translated insurance pages', () => {
    expect(literalKeys.size).toBeGreaterThan(100);
  });

  it.each([...literalKeys].sort())('%s exists in English and Arabic', (key) => {
    expect(formsOf(en, key).length, `missing in English: ${key}`).toBeGreaterThan(0);
    expect(formsOf(ar, key).length, `missing in Arabic: ${key}`).toBeGreaterThan(0);
  });

  it('Arabic texts are really translated (not copied English)', () => {
    // Texts that are the same in both languages on purpose (symbols / placeholders only).
    const SAME_ON_PURPOSE = new Set(['insurance.dashboard.loadingValue', 'insurance.dashboard.targetSeparator', 'insurance.chart.cell', 'insurance.fraud.busy']);
    const copied = [...literalKeys]
      .filter((key) => !SAME_ON_PURPOSE.has(key))
      .flatMap((key) => formsOf(en, key).map((form) => [form, form.replace(/_(one|other)$/, '_other')] as const))
      .filter(([enForm, arForm]) => typeof en.get(enForm) === 'string' && en.get(enForm) === ar.get(arForm))
      .map(([enForm]) => enForm);
    expect(copied).toEqual([]);
  });
});

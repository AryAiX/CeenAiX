import { describe, expect, it } from 'vitest';
import arCommon from '../locales/ar/common.json';
import arExtra from '../locales/ar/extra.json';
import arInsurancePage from '../locales/ar/insurancePage.json';
import enCommon from '../locales/en/common.json';
import enExtra from '../locales/en/extra.json';
import enInsurancePage from '../locales/en/insurancePage.json';

// index.ts merges the locale files with a shallow spread, so a top-level section that appears in two
// files hides every key of the earlier file's copy.
describe.each([
  ['en', [enCommon, enExtra, enInsurancePage]],
  ['ar', [arCommon, arExtra, arInsurancePage]],
] as const)('%s locale files', (_lang, files) => {
  it('do not share top-level sections', () => {
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const file of files) {
      for (const key of Object.keys(file)) {
        if (seen.has(key)) duplicates.push(key);
        seen.add(key);
      }
    }
    expect(duplicates).toEqual([]);
  });
});

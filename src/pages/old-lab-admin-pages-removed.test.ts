import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import * as hooks from '../hooks';

const root = process.cwd();

/** Old pages that no route used any more: every lab and admin address opens Portal.tsx. */
const OLD_FILES = [
  'src/pages/lab/Dashboard.tsx',
  'src/pages/lab/Radiology.tsx',
  'src/pages/lab/Referrals.tsx',
  'src/pages/lab/ResultEntry.tsx',
  'src/pages/lab/navItems.ts',
  'src/pages/admin/AIAnalytics.tsx',
  'src/pages/admin/Compliance.tsx',
  'src/pages/admin/Dashboard.tsx',
  'src/pages/admin/Diagnostics.tsx',
  'src/pages/admin/Organizations.tsx',
  'src/pages/admin/SystemHealth.tsx',
  'src/pages/admin/Users.tsx',
  'src/pages/admin/navItems.ts',
  'src/hooks/use-lab-dashboard.ts',
];

/** Empty placeholder hooks that only the old pages used. */
const OLD_HOOKS = [
  'useLabDashboard',
  'useLabOrderActions',
  'useLabOrderDetail',
  'useLabDashboardStub',
  'useLabReferralsStub',
  'useLabResultEntryStub',
  'useLabRadiologyStub',
  'useAdminMetricsStub',
  'useAdminComplianceStub',
  'useAdminSystemHealthStub',
  'useAdminOrganizationsStub',
  'useAdminUsersStub',
  'useAdminDiagnosticsStub',
  'useAdminAiAnalyticsStub',
];

/** Texts that only the old pages showed. */
const OLD_TEXT_GROUPS: Array<[string, string]> = [
  ['lab', 'dashboard'],
  ['lab', 'resultEntry'],
  ['lab', 'referrals'],
  ['lab', 'radiology'],
  ['admin', 'compliance'],
  ['admin', 'users'],
  ['admin', 'systemHealth'],
  ['admin', 'organizations'],
  ['admin', 'diagnostics'],
  ['admin', 'dashboard'],
  ['admin', 'aiAnalytics'],
];

describe('Unused old lab and admin files are removed (QA-588, A-015)', () => {
  it.each(OLD_FILES)('%s is gone', (file) => {
    expect(existsSync(join(root, file))).toBe(false);
  });

  it.each(OLD_HOOKS)('%s is no longer exported', (name) => {
    expect(hooks).not.toHaveProperty(name);
  });

  it.each(['en', 'ar'])('the %s texts of the old pages are removed', (language) => {
    const texts = JSON.parse(readFileSync(join(root, `src/locales/${language}/extra.json`), 'utf8')) as Record<
      string,
      Record<string, unknown>
    >;
    for (const [group, page] of OLD_TEXT_GROUPS) {
      expect(texts[group]).not.toHaveProperty(page);
    }
  });

  it('the current lab and admin pages still have their texts', () => {
    for (const language of ['en', 'ar']) {
      const texts = JSON.parse(readFileSync(join(root, `src/locales/${language}/extra.json`), 'utf8')) as Record<
        string,
        Record<string, unknown>
      >;
      expect(texts.admin).toHaveProperty('clinics');
      expect(Object.keys(texts.lab).length).toBeGreaterThan(0);
    }
  });
});

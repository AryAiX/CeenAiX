import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Pill } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';

vi.mock('../lib/auth-context', () => ({ useAuth: vi.fn() }));

import { useAuth } from '../lib/auth-context';
import { OpsShell } from './OpsShell';

const navItems = [
  { href: '/pharmacy/dashboard', label: 'Dashboard', icon: Pill, section: 'main' as const },
  { href: '/pharmacy/dispensing', label: 'Prescriptions', icon: Pill, section: 'main' as const, badge: 3 },
];

const renderShell = (path = '/pharmacy/dashboard') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <OpsShell title="Pharmacy dashboard" subtitle="QA Test Pharmacy · Nov 30, 2026" navItems={navItems} variant="pharmacy">
        <p>Page content</p>
      </OpsShell>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useAuth).mockReturnValue({
    profile: { full_name: 'Abud Test', role: 'pharmacy' },
    user: { email: 'pharmacy-portal-abud@test.com' },
    signOut: vi.fn().mockResolvedValue({ error: null }),
  } as never);
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('OpsShell pharmacy frame (QA-307)', () => {
  it('shows the signed-in person, not a made-up pharmacy, licence or status', () => {
    renderShell();
    expect(screen.getByTestId('pharmacy-user-card')).toHaveTextContent('Abud TestPharmacy team');
    const page = document.body.textContent ?? '';
    for (const madeUp of [
      'Al Shifa Pharmacy',
      'الشفاء للصيدلة',
      'Al Barsha',
      'DHA Licensed',
      'Head Pharmacist',
      'Active shift',
      'DHA COMPLIANT',
      'DHA-PHARM-2019-003481',
      'Live prescription queue',
      'DB-bound',
      'DHA sync ready',
      'synced from Supabase',
    ]) {
      expect(page).not.toContain(madeUp);
    }
    expect(page).not.toContain('✅');
  });

  it('shows the page caption the page gives, and nothing made up when there is none', () => {
    const { unmount } = renderShell();
    expect(screen.getByText('QA Test Pharmacy · Nov 30, 2026')).toBeInTheDocument();
    unmount();
    render(
      <MemoryRouter>
        <OpsShell title="Pharmacy" navItems={navItems} variant="pharmacy">
          <p>x</p>
        </OpsShell>
      </MemoryRouter>
    );
    expect(screen.queryByText('Live operations')).toBeNull();
  });

  it('shows the person card in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderShell();
    expect(screen.getByTestId('pharmacy-user-card')).toHaveTextContent('فريق الصيدلية');
  });
});

describe('OpsShell pharmacy top bar (QA-308)', () => {
  it('has no buttons that do nothing: no barcode, manual Rx, bell or menu arrow', () => {
    renderShell();
    const top = screen.getByTestId('pharmacy-top-actions');
    expect(top.querySelectorAll('button')).toHaveLength(0);
    expect(screen.queryByText('Scan Barcode')).toBeNull();
    expect(screen.queryByText('New Manual Rx')).toBeNull();
    expect(top).toHaveTextContent('ATAbud Test');
  });

  it('shows initials for a one-word Arabic name', () => {
    vi.mocked(useAuth).mockReturnValue({ profile: { full_name: 'مريم' }, user: null, signOut: vi.fn() } as never);
    renderShell();
    expect(screen.getByTestId('pharmacy-top-actions')).toHaveTextContent('مر');
  });
});

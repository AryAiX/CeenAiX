import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PharmacyFacilityProfile } from '../../hooks/use-pharmacy-prescription-queue';
import i18n from '../../i18n';
import { PharmacyLicenceFacts } from './PharmacyLicenceFacts';

const profile = (overrides: Partial<PharmacyFacilityProfile> = {}) =>
  ({
    displayName: 'Test Pharmacy',
    licenseNumber: 'PH-1',
    licenseValidUntil: '2027-06-01',
    dhaConnected: true,
    nabidhConnected: false,
    regulatoryConfirmedAt: '2026-12-20T08:00:00Z',
    ...overrides,
  }) as PharmacyFacilityProfile;

const renderFacts = (value: PharmacyFacilityProfile | null) => {
  render(
    <MemoryRouter>
      <PharmacyLicenceFacts profile={value} />
    </MemoryRouter>
  );
  return screen.getByRole('region');
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-25T10:00:00Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  await i18n.changeLanguage('en');
});

describe('PharmacyLicenceFacts (QA-638)', () => {
  it('shows the confirmed licence and connections, the source and the last check', () => {
    const card = renderFacts(profile());

    expect(screen.getByTestId('licence-state')).toHaveTextContent('Licence valid');
    expect(card).toHaveTextContent('Licence numberPH-1');
    expect(card).toHaveTextContent('Valid untilJun 1, 2027');
    expect(card).toHaveTextContent('DHA connectionConfirmed');
    expect(card).toHaveTextContent('NABIDH connectionNot confirmed');
    expect(card).toHaveTextContent('Source: checked by the CeenAiX team. Last checked: Dec 20, 2026.');
    expect(card).not.toHaveTextContent(/Compliant|%/);
  });

  it('says clearly when the licence expired or expires soon', () => {
    const { unmount } = render(
      <MemoryRouter>
        <PharmacyLicenceFacts profile={profile({ licenseValidUntil: '2026-12-24' })} />
      </MemoryRouter>
    );
    expect(screen.getByTestId('licence-state')).toHaveTextContent('Licence expired');
    unmount();
    expect(renderFacts(profile({ licenseValidUntil: '2027-01-10' }))).toHaveTextContent('Licence expires soon');
  });

  it('treats a number and flags that nobody confirmed as not confirmed', () => {
    const card = renderFacts(profile({ regulatoryConfirmedAt: null, nabidhConnected: true }));

    expect(screen.getByTestId('licence-state')).toHaveTextContent('Licence not confirmed');
    expect(card).toHaveTextContent('DHA connectionNot confirmed');
    expect(card).toHaveTextContent('NABIDH connectionNot confirmed');
    expect(card).toHaveTextContent('Last checked: no check recorded.');
  });

  it('works for a pharmacy without a profile, in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const card = renderFacts(null);

    expect(screen.getByTestId('licence-state')).toHaveTextContent('الترخيص غير مؤكد');
    expect((card.textContent ?? '').match(/[A-Za-z]{2,}|[0-9]/g)).toBeNull();
  });
});

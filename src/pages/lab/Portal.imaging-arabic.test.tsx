import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockScreen } from '../../test/phone-screen';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabPortalData } from '../../hooks';
import i18n from '../../i18n';
import { LabImagingEquipment, LabImagingOrders, LabImagingQueue, LabRadiologyReports } from './Portal';
import { labEquipment, labImagingStudy, labPortalData } from './test-fixtures';

let previousTz: string | undefined;
let restoreScreen: () => void = () => undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
});

afterEach(async () => {
  process.env.TZ = previousTz;
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderPage = (Page: () => JSX.Element, overrides: Partial<LabPortalData>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData(overrides),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <Page />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const noPhysicalSides = (page: HTMLElement) =>
  expect(page.querySelector('.text-left, .text-right, [class*=" ml-"], [class*=" mr-"], .border-r, .border-l, .left-0, .right-0')).toBeNull();

// 06:00 UTC = 10:00 in Dubai (01:00 in New York).
const studies = [
  labImagingStudy({ id: 'a', accession: 'XR-1', modality: 'X-Ray', status: 'scheduled', scheduledAt: '2026-12-07T06:00:00.000Z' }),
  labImagingStudy({ id: 'b', accession: 'US-1', modality: 'Ultrasound', status: 'report_pending' }),
  labImagingStudy({ id: 'c', accession: 'CT-9', modality: 'CT', status: 'ordered', priority: 'Urgent', clinicalIndication: 'Cough' }),
  labImagingStudy({ id: 'd', accession: 'CT-8', modality: 'CT', status: 'released', impression: 'Normal.' }),
];

describe('Imaging pages in Arabic, Dubai time and on a phone (QA-438)', () => {
  it('filters by the modalities in the data (the fixed list missed "X-Ray" and "Ultrasound")', () => {
    const page = renderPage(LabImagingQueue, { imagingStudies: studies });

    fireEvent.click(within(page).getByRole('button', { name: 'X-Ray' }));
    expect(page).toHaveTextContent('Dec 7 · 10:00');
    expect(within(page).getByRole('button', { name: 'X-Ray' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(page).queryByRole('button', { name: /USS|MAMMO|PET/ })).not.toBeInTheDocument();
    fireEvent.click(within(page).getByRole('button', { name: 'Ultrasound' }));
    expect(page).toHaveTextContent('Waiting for report');
  });

  it('queue is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderPage(LabImagingQueue, { imagingStudies: studies });

    expect(within(page).getByRole('button', { name: 'كل الأنواع' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'بانتظار التقرير' })).toBeInTheDocument();
    expect(within(page).getByRole('heading', { name: 'مجدولة' })).toBeInTheDocument();
    expect(page).not.toHaveTextContent(/All ●|ACTIVE NOW|REPORT PENDING|SCHEDULED|Released|Reported/);
    noPhysicalSides(page);
  });

  it('orders are in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderPage(LabImagingOrders, { imagingStudies: studies });

    expect(within(page).getByRole('button', { name: /جديدة \(١\)/ })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'قبول وجدولة' })).toBeInTheDocument();
    expect(page).toHaveTextContent('الدواعي السريرية: Cough');
    expect(page).toHaveTextContent('عاجل');
    expect(page).not.toHaveTextContent(/PATIENT|DOCTOR|Clinical Indication|Priority:|Accept & Schedule|Urgent/);
    noPhysicalSides(page);
  });

  it('reports are in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderPage(LabRadiologyReports, { imagingStudies: studies });

    expect(within(page).getByRole('button', { name: /بانتظار \(١\)/ })).toBeInTheDocument();
    expect(page).toHaveTextContent('الدواعي السريرية');
    expect(page).not.toHaveTextContent(/Start Reporting|Pending \(|CLINICAL INDICATION|▶ Report/);
    noPhysicalSides(page);
  });

  it('reports list sits above the report on a phone', () => {
    restoreScreen = mockScreen(true);
    const page = renderPage(LabRadiologyReports, { imagingStudies: studies });

    const aside = page.querySelector('aside') as HTMLElement;
    expect(aside).not.toHaveClass('w-80');
    expect(within(page).getByLabelText('Impression *')).toBeInTheDocument();
  });

  it('equipment card labels are in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderPage(LabImagingEquipment, {
      equipment: [labEquipment({ department: 'radiology', reagents: [], maintenanceDueAt: '2026-12-09T06:00:00.000Z' })],
    });

    // QA-443: "Today" and "Uptime" were removed (fixed numbers nothing updates).
    expect(page).toHaveTextContent('آخر ضبط جودة');
    expect(page).toHaveTextContent('موعد الصيانة');
    expect(page).not.toHaveTextContent(/Today|Uptime|Last QC|Maintenance due/);
  });
});

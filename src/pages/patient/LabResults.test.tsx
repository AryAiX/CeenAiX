import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePatientLabResults } from '../../hooks';
import type { PatientLabOrderRecord } from '../../hooks/use-patient-lab-results';
import i18n from '../../i18n';
import { useAuth } from '../../lib/auth-context';
import { labItemDisplayStatus } from '../../lib/lab-report-item';
import { PatientLabResults } from './LabResults';

vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, usePatientLabResults: vi.fn() };
});
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));

type ItemInput = { id: string; test_name: string; numeric_value?: number | null; status_category?: string | null; is_abnormal?: boolean | null };

const item = (input: ItemInput) => ({
  lab_order_id: 'order',
  parent_item_id: null,
  result_value: input.numeric_value == null ? null : String(input.numeric_value),
  result_unit: 'mg/dL',
  reference_text: null,
  reference_min: null,
  reference_max: null,
  status: 'resulted',
  status_label: null,
  description: null,
  loinc_code: null,
  numeric_value: null,
  status_category: null,
  is_abnormal: null,
  ...input,
});

function order(id: string, labName: string, releasedAt: string, items: ReturnType<typeof item>[]): PatientLabOrderRecord {
  const statuses = items.map((row) => labItemDisplayStatus(row as never));
  return {
    id,
    patient_id: 'patient-1',
    doctor_id: 'doctor-1',
    status: 'resulted',
    ordered_at: releasedAt,
    results_released_at: releasedAt,
    lab_order_code: `LAB-${id}`,
    overall_comment: null,
    due_by: null,
    doctorName: 'Doctor 1',
    doctorSpecialty: null,
    labName,
    labCity: null,
    labAddress: null,
    labShortCode: null,
    labDhaAccreditationCode: null,
    labGradientFrom: null,
    labGradientTo: null,
    items: items as never,
    parentItems: items as never,
    subItemsByParent: {},
    abnormalCount: items.filter((row) => row.is_abnormal === true).length,
    resultedCount: items.length,
    pendingCount: 0,
    normalCount: statuses.filter((status) => status === 'normal').length,
    monitorCount: statuses.filter((status) => status !== 'normal' && status !== 'pending').length,
    reviewStatus: 'pending',
    daysUntilDue: null,
    daysSinceOrdered: 3,
    trends: {},
    isUpcoming: false,
  } as unknown as PatientLabOrderRecord;
}

// The lab set "High" on the glucose result but left the abnormal flag empty (the lab portal often does this).
const highVisit = order('high', 'Alpha Lab', '2026-12-10T08:00:00Z', [
  item({ id: 'glucose', test_name: 'Glucose', numeric_value: 210, status_category: 'high', is_abnormal: null }),
]);
const normalVisit = order('normal', 'Beta Lab', '2026-11-10T08:00:00Z', [
  item({ id: 'vitd', test_name: 'Vitamin D', numeric_value: 40, status_category: 'normal', is_abnormal: false }),
]);

function renderPage() {
  return render(
    <MemoryRouter>
      <PatientLabResults />
    </MemoryRouter>
  );
}

describe('PatientLabResults "to monitor" and history filters (QA-551)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(usePatientLabResults).mockReturnValue({
      data: [highVisit, normalVisit],
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);
  });

  it('counts a result with a High badge as one to monitor', async () => {
    renderPage();
    // The History box under the stat strip: "Across 2 lab visits · 1 to monitor".
    expect(await screen.findByText('Across 2 lab visits · 1 to monitor')).toBeInTheDocument();
  });

  it('lists a visit with a High result under "Abnormal only" and not under "Normal only"', async () => {
    renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('tab', { name: /History/ }));
    const filters = await screen.findByRole('radiogroup');

    await user.click(within(filters).getByRole('radio', { name: 'Abnormal only' }));
    expect(screen.getByText('Alpha Lab')).toBeInTheDocument();
    expect(screen.queryByText('Beta Lab')).not.toBeInTheDocument();

    await user.click(within(filters).getByRole('radio', { name: 'Normal only' }));
    expect(screen.getByText('Beta Lab')).toBeInTheDocument();
    expect(screen.queryByText('Alpha Lab')).not.toBeInTheDocument();
  });
});

function upcomingOrder(prices: { unit: number | null; insurance: number | null; patient: number | null; total: number | null }) {
  const base = order('upcoming', 'Gamma Lab', '2026-12-14T08:00:00Z', [
    {
      ...item({ id: 'lipid', test_name: 'Lipid panel' }),
      status: 'ordered',
      fasting_required: false,
      unit_cost_aed: prices.unit,
      insurance_coverage_aed: prices.insurance,
      patient_cost_aed: prices.patient,
    } as never,
  ]);
  return {
    ...base,
    status: 'ordered',
    results_released_at: null,
    isUpcoming: true,
    daysUntilDue: 5,
    total_cost_aed: prices.total,
    insurance_coverage_aed: prices.insurance,
    patient_cost_aed: prices.patient,
  } as unknown as PatientLabOrderRecord;
}

describe('PatientLabResults upcoming test prices (QA-552)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
  });

  const openUpcoming = async () => {
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: /Upcoming/ }));
    return screen.findByText('Lipid panel');
  };

  it('says "Price not set yet" instead of AED 0 when the lab has not set a price', async () => {
    vi.mocked(usePatientLabResults).mockReturnValue({
      data: [upcomingOrder({ unit: null, insurance: null, patient: null, total: null })],
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);

    await openUpcoming();

    expect(document.body).not.toHaveTextContent('AED 0');
    expect(screen.queryByText(/You pay/)).not.toBeInTheDocument();
    // Per-test line, per-test "you pay", and the 3 rows of the cost summary.
    expect(screen.getAllByText('Price not set yet')).toHaveLength(5);
  });

  it('still shows real prices, including a real zero', async () => {
    vi.mocked(usePatientLabResults).mockReturnValue({
      data: [upcomingOrder({ unit: 1200, insurance: 1200, patient: 0, total: 1200 })],
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);

    await openUpcoming();

    expect(screen.getByText(/AED 1,200 · insurance: AED 1,200/)).toBeInTheDocument();
    expect(screen.getByText('You pay: AED 0')).toBeInTheDocument();
    expect(screen.getAllByText('AED 1,200')).toHaveLength(2);
    expect(screen.queryByText('Price not set yet')).not.toBeInTheDocument();
  });
});

describe('PatientLabResults load error (QA-553)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
  });

  it('shows a plain message and keeps the database error out of the page', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const refetch = vi.fn();
    vi.mocked(usePatientLabResults).mockReturnValue({
      data: [],
      loading: false,
      error: 'permission denied for table lab_orders',
      refetch,
    } as never);

    renderPage();

    const alert = (await screen.findByText('Your lab results could not be loaded right now.')).closest('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(document.body).not.toHaveTextContent('permission denied');
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('lab results failed to load'), 'permission denied for table lab_orders');

    await userEvent.click(within(alert as HTMLElement).getByRole('button', { name: 'Retry' }));
    expect(refetch).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

describe('PatientLabResults share by email (QA-554)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(usePatientLabResults).mockReturnValue({ data: [normalVisit], loading: false, error: null, refetch: vi.fn() } as never);
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const shareByEmail = async (shareLabel: string, emailLabel: string, reportsTab: RegExp) => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: reportsTab }));
    await user.click(await screen.findByRole('button', { name: shareLabel }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: emailLabel }));
    await user.click(within(dialog).getByRole('button', { name: shareLabel }));
    const url = String(open.mock.calls[0]?.[0] ?? '');
    open.mockRestore();
    return new URLSearchParams(url.replace(/^mailto:\?/, '')).get('subject');
  };

  it('uses the English subject on the English page', async () => {
    await i18n.changeLanguage('en');
    expect(await shareByEmail('Share', 'Email', /Reports/)).toBe('Lab Results Report');
  });

  it('uses the Arabic subject on the Arabic page', async () => {
    await i18n.changeLanguage('ar');
    const reportsTab = new RegExp(i18n.t('patientUi.labs.boxes.reports'));
    expect(await shareByEmail('مشاركة', 'البريد الإلكتروني', reportsTab)).toBe('تقرير نتائج المختبر');
  });
});

describe('PatientLabResults corrected result (QA-619, Q9)', () => {
  it('shows that the lab corrected a released result, when and why', async () => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    const corrected = order('corrected', 'Gamma Lab', '2026-12-12T08:00:00Z', [
      {
        ...item({ id: 'glucose-c', test_name: 'Glucose', numeric_value: 6.2, status_category: 'normal', is_abnormal: false }),
        corrected_at: '2026-12-13T06:30:00.000Z',
        correction_reason: 'Sample re-run after calibration',
      } as ReturnType<typeof item>,
    ]);
    vi.mocked(usePatientLabResults).mockReturnValue({ data: [corrected], loading: false, error: null, refetch: vi.fn() } as never);
    renderPage();

    const note = await screen.findByTestId('corrected-result');
    expect(note).toHaveTextContent('Corrected');
    expect(note).toHaveTextContent('The lab corrected this result on Dec 13, 2026 at 10:30.');
    expect(note).toHaveTextContent('Reason: Sample re-run after calibration');
  });
});

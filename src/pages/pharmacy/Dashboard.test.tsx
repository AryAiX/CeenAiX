// The browser here is NOT in Dubai (and west of UTC): "today" is the Dubai day.
process.env.TZ = 'America/New_York';

import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { mockScreen } from '../../test/phone-screen';

vi.mock('../../components/OpsShell', () => ({
  OpsShell: ({ children, title, subtitle }: { children: ReactNode; title?: string; subtitle?: string }) => (
    <div>
      <header data-testid="shell-header">
        <span>{title}</span>
        <span>{subtitle}</span>
      </header>
      {children}
    </div>
  ),
}));
vi.mock('../../hooks', () => ({ usePharmacyPrescriptionQueue: vi.fn(), usePharmacyUnreadMessages: vi.fn() }));
// QA-602: the live new-prescriptions count (Supabase Realtime) is set by each test
const liveQueue = vi.hoisted(() => ({ newCount: 0, organizationIds: [] as unknown[] }));
vi.mock('../../hooks/use-pharmacy-live-queue', () => ({
  usePharmacyLiveQueue: (organizationId: unknown) => {
    liveQueue.organizationIds.push(organizationId);
    return { newCount: liveQueue.newCount };
  },
}));

import { usePharmacyPrescriptionQueue, usePharmacyUnreadMessages } from '../../hooks';
import { PharmacyDashboard } from './Dashboard';

type Workflow = 'new' | 'in_progress' | 'on_hold' | 'dispensed' | 'picked_up' | 'cancelled';

const line = (id: string, prescriptionId: string, workflowStatus: Workflow, extra: Record<string, unknown> = {}) => ({
  id,
  prescriptionId,
  externalRef: id,
  patientName: 'Test Patient',
  prescriber: 'Dr Test',
  medication: 'Amoxicillin 500 mg',
  quantity: 10,
  priority: 'routine',
  status: 'verifying',
  workflowStatus,
  isDispensed: workflowStatus === 'dispensed' || workflowStatus === 'picked_up',
  waitMinutes: 30,
  receivedAt: '2026-11-29T05:00:00Z',
  insurer: 'Daman',
  ...extra,
});

const stockItem = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  sku: `SKU-${id}`,
  stock: 100,
  reorderPoint: 20,
  expiredStock: 0,
  expiringSoon: false,
  status: 'healthy',
  expiryMonth: null,
  ...extra,
});

const showDashboard = (data: Record<string, unknown> = {}) =>
  vi.mocked(usePharmacyPrescriptionQueue).mockReturnValue({
    data: {
      queue: [],
      inventory: [],
      claims: [],
      claimsInReview: 0,
      lowStockAlerts: 0,
      organization: { id: 'org-1', name: 'QA Org' },
      profile: { displayName: 'QA Test Pharmacy', dhaConnected: true },
      ...data,
    },
    loading: false,
    error: null,
    refetch: vi.fn(),
  } as never);

const renderPage = () =>
  render(
    <MemoryRouter>
      <PharmacyDashboard />
    </MemoryRouter>
  );

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const kpi = (label: string) => text(screen.getByText(label).closest('a'));

beforeEach(() => {
  vi.clearAllMocks();
  liveQueue.newCount = 0;
  liveQueue.organizationIds.length = 0;
  vi.mocked(usePharmacyUnreadMessages).mockReturnValue(0);
  vi.useFakeTimers({ toFake: ['Date'] });
  // 30 Nov 2026 01:00 in Dubai; still 29 Nov in New York and UTC.
  vi.setSystemTime(new Date('2026-11-29T21:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  await i18n.changeLanguage('en');
});

describe('PharmacyDashboard figures (QA-301)', () => {
  const todayInDubai = '2026-11-29T20:30:00Z'; // 30 Nov 00:30 in Dubai
  const yesterday = '2026-11-29T10:00:00Z'; // 29 Nov in Dubai

  it('counts the prescriptions received today in Dubai, not every prescription ever', () => {
    showDashboard({
      queue: [
        line('t1', 'rx-1', 'dispensed', { receivedAt: todayInDubai }),
        line('t2', 'rx-2', 'new', { receivedAt: todayInDubai }),
        line('t3', 'rx-3', 'on_hold', { receivedAt: todayInDubai }),
        line('t4', 'rx-4', 'dispensed', { receivedAt: yesterday }),
        line('t5', 'rx-5', 'new', { receivedAt: yesterday }),
      ],
    });
    renderPage();
    expect(kpi('Received Today')).toBe('3Received Today1 dispensed · 1 open · 1 on hold');
  });

  it('shows the claims paid today in Dubai, not every paid claim ever, without the table name', () => {
    showDashboard({
      claims: [
        { id: 'c1', status: 'paid', amountAed: 100, paidAt: '2026-11-29T20:30:00Z' },
        { id: 'c2', status: 'paid', amountAed: 900, paidAt: '2026-11-20T10:00:00Z' },
        { id: 'c3', status: 'pending', amountAed: 50, paidAt: null },
      ],
    });
    renderPage();
    expect(kpi('Paid Today')).toMatch(/^AED\s?100Paid Today1 claim paid today$/);
    expect(document.body.textContent).not.toMatch(/pharmacy_claims/);
  });

  it('has no made-up "DHA Status: Compliant" card or "DHA record ready" text', () => {
    showDashboard({ queue: [line('t1', 'rx-1', 'dispensed', { receivedAt: todayInDubai })] });
    renderPage();
    expect(screen.queryByText('DHA Status')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Compliant|ready for DHA|DHA record ready/);
  });

  it('shows the cards in Arabic', async () => {
    await i18n.changeLanguage('ar');
    showDashboard();
    renderPage();
    expect(screen.getByText('المستلمة اليوم')).toBeInTheDocument();
    expect(screen.getByText('المدفوع اليوم')).toBeInTheDocument();
  });
});


describe('PharmacyDashboard messages card (QA-302)', () => {
  it('shows the real unread count and on-hold prescriptions, no made-up texts', () => {
    vi.mocked(usePharmacyUnreadMessages).mockReturnValue(3);
    showDashboard();
    renderPage();
    expect(text(screen.getByTestId('messages-unread'))).toBe('Unread messages3 unread messagesOpen Messages');
    expect(text(screen.getByTestId('messages-on-hold'))).toBe('Prescriptions on holdNo prescriptions on holdOpen Dispensing');
    expect(document.body.textContent).not.toMatch(/Pharmacy → Doctor|Awaiting response|synced with patient medication plans|Ready for app notifications/);
  });

  it('says "No unread messages" when there are none, in Arabic too', async () => {
    showDashboard();
    renderPage();
    expect(screen.getByTestId('messages-unread')).toHaveTextContent('No unread messages');
    await i18n.changeLanguage('ar');
    expect(await screen.findByText('لا توجد رسائل غير مقروءة')).toBeInTheDocument();
  });
});

describe('PharmacyDashboard queue (QA-303)', () => {
  const PRESCRIPTION = '1a2b3c4d-1111-2222-3333-444455556666';

  it('uses the same status as Dispensing: on hold by its status, cancelled medicines ignored, longest wait first', () => {
    showDashboard({
      queue: [
        // On hold by status, with a quantity (the old page called it NEW).
        line('t1', 'rx-hold', 'on_hold', { waitMinutes: 20, quantity: 5 }),
        line('t2', 'rx-new', 'new', { waitMinutes: 90 }),
        // One dispensed + one cancelled medicine: dispensed (the old page kept it in the queue).
        line('t3', 'rx-done', 'dispensed'),
        line('t4', 'rx-done', 'cancelled'),
        line('t5', PRESCRIPTION, 'in_progress', { waitMinutes: 45, insurer: undefined, insuranceProvider: 'AXA' }),
      ],
    });
    renderPage();
    const rows = screen.getAllByTestId('queue-row').map((row) => text(row));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/^New/);
    expect(rows[1]).toMatch(/^In progress/);
    expect(rows[1]).toContain('RX-1A2B3C4D');
    expect(rows[1]).toContain('AXA');
    expect(rows[1]).toMatch(/Continue$/);
    expect(rows[2]).toMatch(/^On hold/);
    expect(rows[2]).toMatch(/Resume$/);
    expect(document.body.textContent).not.toMatch(/live Rx|Insurance review/);
  });

  it('shows the queue texts in Arabic', async () => {
    await i18n.changeLanguage('ar');
    showDashboard({ queue: [line('t1', 'rx-1', 'on_hold', { insuranceProvider: '' })] });
    renderPage();
    const row = within(screen.getByTestId('queue-row'));
    expect(row.getByText('معلّقة')).toBeInTheDocument();
    expect(row.getByText('استئناف')).toBeInTheDocument();
    expect(row.getByText('روتيني')).toBeInTheDocument();
  });
});

describe('PharmacyDashboard stock alerts (QA-304)', () => {
  it('counts like Inventory (expired stock, low and expiring) and offers no ordering', () => {
    showDashboard({
      lowStockAlerts: 4,
      inventory: [
        stockItem('Healthy'),
        stockItem('Amoxicillin', { stock: 15, status: 'low', expiringSoon: true }),
        stockItem('Metformin', { stock: 0, status: 'out', expiredStock: 4 }),
        stockItem('Insulin', { stock: 60, status: 'healthy', expiredStock: 3 }),
        stockItem('Ibuprofen', { stock: 60, status: 'near_expiry', expiringSoon: true }),
      ],
    });
    renderPage();
    const alerts = screen.getAllByTestId('stock-alert').map((el) => text(el));
    expect(alerts).toHaveLength(4);
    expect(alerts[0]).toBe('MetforminSKU-Metformin · 0 usable unitsOut of stock · Expired units on the shelfView in Inventory');
    expect(alerts[1]).toContain('Expired units on the shelf');
    expect(alerts[2]).toContain('Below the reorder level · Expiring soon');
    const card = screen.getAllByText('Stock Alerts').map((el) => el.closest('a')).find(Boolean) ?? null;
    expect(text(card)).toBe('4Stock Alerts1 out · 1 low · 2 expiring · 2 expired');
    expect(document.body.textContent).not.toMatch(/Order Urgently|Order Now|live queue demand|SKUs are covered/);
  });

  it('says plainly when nothing needs attention', () => {
    showDashboard({ inventory: [stockItem('Healthy')] });
    renderPage();
    expect(screen.getByText('No items are low, out of stock, expiring soon or expired.')).toBeInTheDocument();
    expect(screen.queryByTestId('stock-banner')).toBeNull();
  });

  it('shows the alerts in Arabic', async () => {
    await i18n.changeLanguage('ar');
    showDashboard({ inventory: [stockItem('Metformin', { stock: 0, status: 'out' })] });
    renderPage();
    const alert = within(screen.getByTestId('stock-alert'));
    expect(alert.getByText('نفد من المخزون')).toBeInTheDocument();
    expect(alert.getByText('عرض في المخزون')).toBeInTheDocument();
  });
});

describe('PharmacyDashboard texts (QA-305)', () => {
  it('shows the pharmacy and the Dubai date in the top bar', () => {
    showDashboard();
    renderPage();
    expect(screen.getByTestId('shell-header')).toHaveTextContent('QA Test Pharmacy · Nov 30, 2026');
  });

  it('shows a plain error message with a translated retry, not the raw error', async () => {
    const refetch = vi.fn();
    vi.mocked(usePharmacyPrescriptionQueue).mockReturnValue({
      data: null,
      loading: false,
      error: 'JWT expired',
      refetch,
    } as never);
    renderPage();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the pharmacy data. Please try again.');
    expect(screen.queryByText('JWT expired')).toBeNull();
    screen.getByRole('button', { name: 'Try again' }).click();
    expect(refetch).toHaveBeenCalled();
  });

  it('shows the licence a CeenAiX admin confirmed, and never "Compliant" (QA-638)', () => {
    showDashboard({
      profile: { displayName: 'QA Test Pharmacy', licenseNumber: 'PH-1', licenseValidUntil: '2026-11-29', dhaConnected: true, nabidhConnected: false, regulatoryConfirmedAt: '2026-01-10T08:00:00Z' },
    });
    renderPage();
    // 30 Nov in Dubai: the licence ran out the day before.
    expect(screen.getByTestId('licence-state')).toHaveTextContent('Licence expired');
    expect(document.body).not.toHaveTextContent('Compliant');
  });

  it('has no English left on the page in Arabic', async () => {
    await i18n.changeLanguage('ar');
    showDashboard({
      queue: [line('t1', 'rx-1', 'new', { waitMinutes: 12, patientName: 'مريم', prescriber: 'د. أحمد', medication: 'أموكسيسيلين', insuranceProvider: 'ضمان' })],
      inventory: [stockItem('ميتفورمين', { stock: 0, status: 'out', sku: 'S1' })],
      profile: { displayName: 'صيدلية الاختبار', dhaConnected: false },
    });
    renderPage();
    const page = (document.body.textContent ?? '').replace(/S1|RX-[A-Z0-9-]+|AED/g, '');
    expect(page.match(/[A-Za-z]{2,}[A-Za-z ]*/g) ?? []).toEqual([]);
    expect(screen.getByText('مر')).toBeInTheDocument();
  });
});

describe('PharmacyDashboard on a phone and right to left (QA-306)', () => {
  let restoreScreen: () => void = () => undefined;

  afterEach(() => {
    restoreScreen();
  });

  it('shows each queue prescription as a card on a phone', () => {
    restoreScreen = mockScreen(true);
    showDashboard({ queue: [line('t1', 'rx-1', 'new', { waitMinutes: 12, insuranceProvider: 'Daman' })] });
    renderPage();
    const card = screen.getByTestId('queue-card');
    expect(text(card)).toBe('NewDispenseTPTest PatientRX-1Amoxicillin 500 mg12 min wait · Qty 10 · Daman · Routine');
    expect(card.className).not.toMatch(/w-\[/);
  });

  it('keeps the row layout on a wide screen', () => {
    restoreScreen = mockScreen(false);
    showDashboard({ queue: [line('t1', 'rx-1', 'new')] });
    renderPage();
    expect(screen.queryByTestId('queue-card')).toBeNull();
    expect(screen.getByTestId('queue-row')).toBeInTheDocument();
  });

  it('uses start / end sides only, so the page mirrors in Arabic', async () => {
    await i18n.changeLanguage('ar');
    showDashboard({
      queue: [line('t1', 'rx-1', 'dispensed', { receivedAt: '2026-11-29T20:30:00Z' })],
      inventory: [stockItem('Metformin', { stock: 0, status: 'out' })],
    });
    const { container } = renderPage();
    screen.getByRole('button', { expanded: false }).click();
    expect(await screen.findByTestId('dispensed-row')).toBeInTheDocument();
    const classes = Array.from(container.querySelectorAll('[class]')).map((el) => el.getAttribute('class') ?? '');
    expect(classes.filter((c) => /(^|\s)(border-l|text-left|ml-|mr-|pl-|pr-)/.test(c))).toEqual([]);
  });
});

describe('PharmacyDashboard new prescriptions, live (QA-602, B-P04)', () => {
  it("listens for the pharmacy's new prescriptions and offers Refresh", () => {
    liveQueue.newCount = 3;
    showDashboard();
    renderPage();
    expect(liveQueue.organizationIds).toContain('org-1');
    const banner = screen.getByTestId('pharmacy-new-prescriptions');
    expect(banner).toHaveTextContent('3 new prescriptions');
    screen.getByRole('button', { name: 'Refresh' }).click();
    expect(vi.mocked(usePharmacyPrescriptionQueue).mock.results[0].value.refetch).toHaveBeenCalled();
  });

  it('shows no banner when nothing new arrived', () => {
    showDashboard();
    renderPage();
    expect(screen.queryByTestId('pharmacy-new-prescriptions')).toBeNull();
  });
});

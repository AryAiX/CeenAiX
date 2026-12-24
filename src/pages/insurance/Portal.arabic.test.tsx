import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } } }));
// QA-375: tests can set who is signed in.
const authState = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ signOut: vi.fn(), ...authState.value }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn() };
});

import i18n from '../../i18n';
import { useInsurancePortal, type InsurancePortalData, type InsurancePreAuthorization } from '../../hooks';
import {
  InsuranceClaims,
  InsuranceFraudDetection,
  InsuranceMembers,
  InsuranceNetworkProviders,
  InsurancePortal,
  InsurancePreAuthorizations,
  InsuranceReports,
  InsuranceRiskAnalytics,
  InsuranceSettings,
} from './Portal';

const preAuth = (id: string, status: InsurancePreAuthorization['status'], extra: Partial<InsurancePreAuthorization> = {}): InsurancePreAuthorization => ({
  id,
  externalRef: `PA-${id}`,
  patientName: `Patient ${id}`,
  patientAge: 40,
  patientGender: 'female',
  planTier: null,
  planLabel: null,
  clinicianName: 'Dr. Test',
  providerName: 'Test Clinic',
  procedureName: `Procedure ${id}`,
  procedureIcdCode: null,
  priority: 'urgent',
  status,
  requestedAmountAed: 2400,
  approvedAmountAed: null,
  coverageLabel: null,
  coveragePercent: null,
  isCeenaixEprescribed: false,
  requestedAt: '2026-11-30T06:00:00.000Z',
  slaDueAt: '2026-11-30T09:00:00.000Z',
  requestType: null,
  decisionAt: null,
  decisionNote: null,
  ...extra,
});

const data: InsurancePortalData = {
  organization: { id: 'org-1', name: 'QA Insurer', slug: 'qa-insurer', city: 'Dubai' },
  profile: null,
  preAuthorizations: [preAuth('LATE', 'review'), preAuth('OK', 'review', { slaDueAt: '2026-11-30T12:15:00.000Z', priority: 'routine' })],
  claims: [
    { id: 'c1', externalRef: 'CLM-1', patientName: 'Demo', planName: 'Plan', planTier: null, claimType: null, providerName: 'Clinic', amountAed: 1950, status: 'approved', submittedAt: '2026-11-30T07:00:00.000Z' },
  ],
  members: [],
  fraudAlerts: [
    { id: 'F1', externalRef: 'FRD-1', subjectName: 'Demo Clinic', subjectType: 'provider', reason: 'Repeat claims', score: 82, exposureAmountAed: 6400, severity: 'high', status: 'open' },
  ],
  networkProviders: [
    { id: 'p1', providerName: 'Provider A', specialty: 'General', claimsCount: 1200, approvalRatePercent: 90, averageCostAed: 500, performanceFlag: 'Standard', denialRatePercent: 8, fraudScore: 'low', networkNote: null },
  ],
  riskSegments: [],
  reportRuns: [],
  settings: [],
};

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <InsurancePortal />
    </MemoryRouter>
  );

describe('Insurance dashboard in Arabic (QA-331)', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T10:00:00.000Z')); // 14:00 Dubai
    vi.mocked(useInsurancePortal).mockReturnValue({ data, loading: false, error: null, refetch: vi.fn() });
    await i18n.changeLanguage('ar');
  });

  afterEach(async () => {
    vi.useRealTimers();
    await i18n.changeLanguage('en');
  });

  it('shows the dashboard texts in Arabic, with no English left in them', () => {
    renderDashboard();
    for (const text of ['موافقات مسبقة معلّقة', 'قائمة الموافقات المسبقة', 'مطالبات اليوم', 'عدد المطالبات وقيمتها', 'تنبيهات الاحتيال', 'أبرز مقدّمي الخدمة في الشبكة']) {
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('موافقتان معلّقتان')).toBeInTheDocument(); // Arabic dual form
    for (const english of ['Pending Pre-Authorizations', 'Pre-Authorization Queue', 'Claims Today', 'Fraud Alerts', 'Top Network Providers', 'View All →', 'Approve', 'Deny', 'OVERDUE']) {
      expect(screen.queryByText(english)).not.toBeInTheDocument();
    }
  });

  it('uses Arabic digits, Arabic money and Arabic month names', () => {
    renderDashboard();
    const main = screen.getByRole('main');
    const text = main.textContent ?? '';
    expect(text).toContain('١٬٩٥٠'); // AED 1,950 claim, Arabic digits
    expect(text).toContain('د.إ.');
    expect(text).toContain('نوفمبر');
    expect(text).not.toMatch(/\bNov\b|\bAED\b/);
  });

  it('words the SLA time and the overdue badge in Arabic', () => {
    renderDashboard();
    const lateRow = screen.getByText('PA-LATE').closest('tr') as HTMLElement;
    expect(within(lateRow).getByText('متأخرة', { selector: 'span.rounded-full' })).toBeInTheDocument();
    expect(within(lateRow).getByText('متأخرة ١ س ٠ د')).toBeInTheDocument();
    const okRow = screen.getByText('PA-OK').closest('tr') as HTMLElement;
    expect(within(okRow).getByText('متبقٍ ٢ س ١٥ د')).toBeInTheDocument();
  });

  it('opens the decision dialog in Arabic', () => {
    renderDashboard();
    const row = screen.getByText('PA-OK').closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'رفض' }));
    const dialog = within(screen.getByRole('dialog', { name: 'رفض الطلب المسبق' }));
    expect(dialog.getByLabelText('سبب الرفض')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument();
  });

  it('shows a decision in Arabic (QA-334)', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data,
        preAuthorizations: [
          preAuth('PART', 'approved', { approvedAmountAed: 600, decisionAt: '2026-11-30T08:05:00.000Z', decisionNote: 'ست جلسات' }),
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: /^المعتمدة/ }));
    const text = screen.getByTestId('preauth-decision').textContent ?? '';
    expect(text).toContain('تمت الموافقة');
    expect(text).toContain('من أصل');
    expect(text).toContain('٦٠٠');
    expect(text).toContain('ملاحظة: ست جلسات');
  });

  it('shows the priority in Arabic (QA-337)', () => {
    renderDashboard();
    const lateRow = screen.getByText('PA-LATE').closest('tr') as HTMLElement;
    expect(within(lateRow).getByTestId('preauth-priority')).toHaveTextContent('عاجلة');
    const okRow = screen.getByText('PA-OK').closest('tr') as HTMLElement;
    expect(within(okRow).getByTestId('preauth-priority')).toHaveTextContent('عادية');
  });

  it('opens the claim decision dialog in Arabic (QA-341)', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data, claims: data.claims.map((claim) => ({ ...claim, status: 'submitted' as const })) },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );
    const row = screen.getByText('CLM-1').closest('tr') as HTMLElement;
    fireEvent.click(within(row).getAllByRole('button')[2]);
    const dialog = within(screen.getByRole('dialog', { name: 'رفض المطالبة' }));
    expect(dialog.getByLabelText('سبب الرفض')).toBeInTheDocument();
    expect(dialog.getByText('مقدّم الخدمة')).toBeInTheDocument();
  });

  it('shows a failed load in Arabic', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(useInsurancePortal).mockReturnValue({ data: null, loading: false, error: 'permission denied', refetch: vi.fn() });
    renderDashboard();
    expect(screen.getByText('تعذّر تحميل بوابة التأمين. حاول مرة أخرى.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'حاول مرة أخرى' })).toBeInTheDocument();
  });
});

describe('Pre-Authorizations page in Arabic (QA-339)', () => {
  beforeEach(async () => {
    vi.mocked(useInsurancePortal).mockReturnValue({ data, loading: false, error: null, refetch: vi.fn() });
    await i18n.changeLanguage('ar');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows the title, subtitle, search box and tabs in Arabic', () => {
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    expect(screen.getByRole('heading', { name: 'الموافقات المسبقة' })).toBeInTheDocument();
    expect(screen.getByText('راجع الطلبات العاجلة والعالية والعادية')).toBeInTheDocument();
    const search = screen.getByRole('searchbox', { name: 'البحث في الموافقات المسبقة' });
    expect(search).toHaveAttribute('placeholder', 'الرقم أو المريض أو الطبيب أو العيادة أو الإجراء…');
    expect(screen.getByRole('button', { name: /^المفتوحة/ })).toBeInTheDocument();
    // The sidebar / top bar are still English until the frame pass; the page content is not.
    const page = within(screen.getByRole('heading', { name: 'الموافقات المسبقة' }).closest('article') as HTMLElement);
    expect(page.queryByText(/Pre-Authorizations|Review urgent|Search request/)).not.toBeInTheDocument();
  });

  it('uses logical classes only (no left / right) in the page content', () => {
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    const physical = /(^|\s)(rtl:)?(text-left|text-right|[mp][lr]-\S+|left-\S+|right-\S+|border-[lr](-\S+)?|rounded-[lr](-\S+)?)(?=\s|$)/;
    const offenders = [...screen.getByRole('main').querySelectorAll<HTMLElement>('[class]')]
      .map((element) => element.getAttribute('class') ?? '')
      .filter((cls) => physical.test(cls));
    expect(offenders).toEqual([]);
  });
});

describe('Claims page in Arabic (QA-348)', () => {
  beforeEach(async () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data, claims: data.claims.map((claim) => ({ ...claim, status: 'submitted' as const, claimType: 'lab' })) },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    await i18n.changeLanguage('ar');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const renderClaims = () =>
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );

  it('shows the title, search box, table headers and buttons in Arabic', () => {
    renderClaims();
    const page = within(screen.getByRole('heading', { name: 'قائمة المطالبات' }).closest('article') as HTMLElement);
    expect(page.getByRole('searchbox', { name: 'البحث في المطالبات' })).toBeInTheDocument();
    for (const header of ['رقم المطالبة', 'العضو', 'مقدّم الخدمة', 'النوع', 'المبلغ', 'الحالة', 'تاريخ التقديم', 'الإجراءات']) {
      expect(page.getByRole('columnheader', { name: header })).toBeInTheDocument();
    }
    const row = within(page.getByText('CLM-1').closest('tr') as HTMLElement);
    expect(row.getByRole('button', { name: 'موافقة' })).toBeInTheDocument();
    expect(row.getByRole('button', { name: 'رفض' })).toBeInTheDocument();
    expect(row.getByText('مختبر')).toBeInTheDocument();
    expect(page.queryByText(/Claims Worklist|Search claim|Claim Ref|^Approve$|^Deny$/)).not.toBeInTheDocument();
  });

  it('uses logical classes only (no left / right) in the page content', () => {
    renderClaims();
    const physical = /(^|\s)(rtl:)?(text-left|text-right|[mp][lr]-\S+|left-\S+|right-\S+|border-[lr](-\S+)?|rounded-[lr](-\S+)?)(?=\s|$)/;
    const offenders = [...screen.getByRole('main').querySelectorAll<HTMLElement>('[class]')]
      .map((element) => element.getAttribute('class') ?? '')
      .filter((cls) => physical.test(cls));
    expect(offenders).toEqual([]);
  });
});

describe('Members page in Arabic (QA-353)', () => {
  beforeEach(async () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data,
        members: [
          { id: 'm1', externalMemberId: 'MBR-001', patientName: 'Demo Member', planName: 'Gold Plan', utilizationPercent: 82, claimCount: 3, riskLevel: 'high', isActive: true },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    await i18n.changeLanguage('ar');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const renderMembers = () =>
    render(
      <MemoryRouter>
        <InsuranceMembers />
      </MemoryRouter>
    );

  it('shows the title, search box, filters and member card in Arabic', () => {
    renderMembers();
    const page = within(screen.getByRole('heading', { name: 'الأعضاء' }).closest('article') as HTMLElement);
    expect(page.getByText('أعضاء الخطط وحالتهم ومستوى خطورة الاستخدام')).toBeInTheDocument();
    expect(page.getByRole('searchbox', { name: 'البحث في الأعضاء' })).toBeInTheDocument();
    const risk = within(page.getByRole('group', { name: 'مستوى الخطورة' }));
    for (const label of ['كل المستويات', 'خطورة عالية', 'خطورة متوسطة', 'خطورة منخفضة']) {
      expect(risk.getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(page.getByText('خطورة عالية', { selector: 'span' })).toBeInTheDocument();
    expect(page.getByText('الاستخدام ٨٢٪')).toBeInTheDocument();
    expect(page.queryByText(/Members|Search by|utilization|risk|^All$/)).not.toBeInTheDocument();
  });

  it('words "no match" in Arabic', () => {
    renderMembers();
    fireEvent.change(screen.getByRole('searchbox', { name: 'البحث في الأعضاء' }), { target: { value: 'zzz' } });
    expect(screen.getByText('لا يوجد أعضاء يطابقون هذه التصفية.')).toBeInTheDocument();
  });

  it('uses logical classes only (no left / right) in the page content', () => {
    renderMembers();
    const physical = /(^|\s)(rtl:)?(text-left|text-right|[mp][lr]-\S+|left-\S+|right-\S+|border-[lr](-\S+)?|rounded-[lr](-\S+)?)(?=\s|$)/;
    const offenders = [...screen.getByRole('main').querySelectorAll<HTMLElement>('[class]')]
      .map((element) => element.getAttribute('class') ?? '')
      .filter((cls) => physical.test(cls));
    expect(offenders).toEqual([]);
  });
});

describe('Fraud Detection page in Arabic (QA-359)', () => {
  beforeEach(async () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data,
        fraudAlerts: [
          { id: 'F1', externalRef: 'FRD-1', subjectName: 'Demo Clinic', subjectType: 'provider', reason: 'Repeat claims', score: 82, exposureAmountAed: 6400, severity: 'high', status: 'open' },
          { id: 'F2', externalRef: 'FRD-2', subjectName: 'Demo Lab', subjectType: 'provider', reason: 'Volume', score: 30, exposureAmountAed: 100, severity: 'low', status: 'investigating' },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    await i18n.changeLanguage('ar');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const renderFraud = () =>
    render(
      <MemoryRouter>
        <InsuranceFraudDetection />
      </MemoryRouter>
    );

  it('shows the KPIs, title, filters, search and cards in Arabic', () => {
    renderFraud();
    const main = within(screen.getByRole('main'));
    for (const label of ['خطورة عالية', 'خطورة متوسطة', 'خطورة منخفضة', 'المبلغ المعرّض للخطر']) {
      expect(main.getAllByText(label).length).toBeGreaterThan(0);
    }
    const page = within(main.getByRole('heading', { name: 'كشف الاحتيال' }).closest('article') as HTMLElement);
    expect(page.getByText('تنبيهان بانتظار الإجراء')).toBeInTheDocument();
    expect(page.getByRole('searchbox', { name: 'البحث في تنبيهات الاحتيال' })).toBeInTheDocument();
    const severity = within(page.getByRole('group', { name: 'مستوى الخطورة' }));
    expect(severity.getByRole('button', { name: 'كل المستويات ٢' })).toBeInTheDocument();
    expect(severity.getByRole('button', { name: 'عالية ١' })).toBeInTheDocument();
    expect(page.getByText(/🔴 عالية · درجة الخطورة ٨٢/)).toBeInTheDocument();
    expect(page.getByText(/🔵 منخفضة · درجة الخطورة ٣٠/)).toBeInTheDocument();
    expect(page.getAllByTestId('fraud-status').map((el) => el.textContent)).toEqual(['مفتوح', 'قيد التحقيق']);
    expect(main.queryByText(/High Risk|Total Exposure|Fraud Detection|Investigation required|Watchlist|^All$|^high$|^low$/)).not.toBeInTheDocument();
  });

  it('words "no match" in Arabic', () => {
    renderFraud();
    fireEvent.change(screen.getByRole('searchbox', { name: 'البحث في تنبيهات الاحتيال' }), { target: { value: 'zzz' } });
    expect(screen.getByText('لا توجد تنبيهات احتيال تطابق هذه التصفية.')).toBeInTheDocument();
  });

  it('uses logical classes only (no left / right) in the page content', () => {
    renderFraud();
    const physical = /(^|\s)(rtl:)?(text-left|text-right|[mp][lr]-\S+|left-\S+|right-\S+|border-[lr](-\S+)?|rounded-[lr](-\S+)?)(?=\s|$)/;
    const offenders = [...screen.getByRole('main').querySelectorAll<HTMLElement>('[class]')]
      .map((element) => element.getAttribute('class') ?? '')
      .filter((cls) => physical.test(cls));
    expect(offenders).toEqual([]);
  });
});

describe('Risk Analytics page in Arabic (QA-363)', () => {
  beforeEach(async () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data,
        riskSegments: [
          { id: 's1', segmentName: 'Cardiology', utilizationPercent: 82, lossRatioPercent: 78, forecastNote: 'PCI demand', updatedAt: '2026-11-30T21:30:00.000Z' },
          { id: 's2', segmentName: 'Orthopedics', utilizationPercent: 76, lossRatioPercent: 82, forecastNote: '', updatedAt: '2026-11-20T08:00:00.000Z' },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    await i18n.changeLanguage('ar');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const renderRisk = () =>
    render(
      <MemoryRouter>
        <InsuranceRiskAnalytics />
      </MemoryRouter>
    );

  it('shows the titles, figures, date and note in Arabic', () => {
    renderRisk();
    const main = within(screen.getByRole('main'));
    expect(main.getByRole('heading', { name: 'تحليلات المخاطر' })).toBeInTheDocument();
    expect(main.getByRole('heading', { name: 'نسبة الخسارة' })).toBeInTheDocument();
    expect(main.getByText('الاستخدام ونسبة الخسارة حسب الفئة')).toBeInTheDocument();
    expect(main.getByText('متوسط فئتين')).toBeInTheDocument();
    expect(main.getByText('الاستخدام ٨٢٪')).toBeInTheDocument();
    expect(main.getByText('نسبة الخسارة ٧٨٪')).toBeInTheDocument();
    expect(main.getByText('٨٠٪')).toBeInTheDocument();
    expect(main.getByText(/^آخر تحديث للأرقام .*ديسمبر/)).toBeInTheDocument();
    expect(main.getByText('ملاحظة: PCI demand')).toBeInTheDocument();
    expect(main.queryByText(/Risk Analytics|Loss ratio|Utilization|Average|Figures updated|Note:/)).not.toBeInTheDocument();
  });

  it('keeps Arabic letters joined in the figure label (no wide letter spacing)', () => {
    renderRisk();
    expect(screen.getByText('متوسط نسبة الخسارة')).toHaveClass('rtl:tracking-normal');
  });

  it('uses logical classes only (no left / right) in the page content', () => {
    renderRisk();
    const physical = /(^|\s)(rtl:)?(text-left|text-right|[mp][lr]-\S+|left-\S+|right-\S+|border-[lr](-\S+)?|rounded-[lr](-\S+)?)(?=\s|$)/;
    const offenders = [...screen.getByRole('main').querySelectorAll<HTMLElement>('[class]')]
      .map((element) => element.getAttribute('class') ?? '')
      .filter((cls) => physical.test(cls));
    expect(offenders).toEqual([]);
  });
});

describe('Network Providers page in Arabic (QA-367)', () => {
  beforeEach(async () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data,
        networkProviders: [
          { id: 'p1', providerName: 'Provider A', specialty: 'Cardiology', claimsCount: 1200, approvalRatePercent: 90, averageCostAed: 500, performanceFlag: 'Standard', denialRatePercent: 8, fraudScore: 'high', networkNote: 'Renewal due', updatedAt: '2026-11-30T21:30:00.000Z' },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    await i18n.changeLanguage('ar');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const renderNetwork = () =>
    render(
      <MemoryRouter>
        <InsuranceNetworkProviders />
      </MemoryRouter>
    );

  it('shows the KPIs, title, search box and table in Arabic', () => {
    renderNetwork();
    const main = within(screen.getByRole('main'));
    const kpi = (label: string) => within(main.getByText(label).closest('article') as HTMLElement);
    expect(kpi('مقدّمو الخدمة في الشبكة').getByText('١')).toBeInTheDocument();
    expect(kpi('إجمالي المطالبات').getByText('١٬٢٠٠')).toBeInTheDocument();
    expect(kpi('متوسط نسبة الموافقة').getByText('٩٠٪')).toBeInTheDocument();
    expect(kpi('بحاجة إلى مراجعة').getByText('١')).toBeInTheDocument();
    const page = within(main.getByRole('heading', { name: 'شبكة مقدّمي الخدمة' }).closest('article') as HTMLElement);
    expect(page.getByText('المطالبات ونسب الموافقة والرفض ومؤشر الاحتيال لكل مقدّم خدمة')).toBeInTheDocument();
    expect(page.getByText(/^آخر تحديث للأرقام .*ديسمبر/)).toBeInTheDocument();
    expect(page.getByRole('searchbox', { name: 'البحث في مقدّمي الخدمة' })).toBeInTheDocument();
    for (const header of ['مقدّم الخدمة', 'المطالبات', 'متوسط القيمة', 'نسبة الموافقة', 'نسبة الرفض', 'مؤشر الاحتيال']) {
      expect(page.getByRole('columnheader', { name: header })).toBeInTheDocument();
    }
    expect(page.getByText('ملاحظة: Renewal due')).toBeInTheDocument();
    expect(main.queryByText(/Network Providers|In-network|Total claims|approval rate|Flagged|Figures updated|Search/)).not.toBeInTheDocument();
  });

  it('words "no match" in Arabic', () => {
    renderNetwork();
    fireEvent.change(screen.getByRole('searchbox', { name: 'البحث في مقدّمي الخدمة' }), { target: { value: 'zzz' } });
    expect(screen.getByText('لا يوجد مقدّمو خدمة يطابقون البحث.')).toBeInTheDocument();
  });

  it('uses logical classes only (no left / right) in the page content', () => {
    renderNetwork();
    const physical = /(^|\s)(rtl:)?(text-left|text-right|[mp][lr]-\S+|left-\S+|right-\S+|border-[lr](-\S+)?|rounded-[lr](-\S+)?)(?=\s|$)/;
    const offenders = [...screen.getByRole('main').querySelectorAll<HTMLElement>('[class]')]
      .map((element) => element.getAttribute('class') ?? '')
      .filter((cls) => physical.test(cls));
    expect(offenders).toEqual([]);
  });
});

describe('Reports page in Arabic (QA-371)', () => {
  const mockReports = (reportRuns: unknown[]) =>
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data, reportRuns } as never,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

  beforeEach(async () => {
    mockReports([
      { id: 'r1', reportName: 'DHA monthly claims ledger', periodLabel: 'April 2026', status: 'ready', storageUrl: null, updatedAt: '2026-11-30T21:30:00.000Z' },
      { id: 'r2', reportName: 'Regulator compliance pack', periodLabel: 'April 2026', status: 'failed', storageUrl: null, updatedAt: null },
      { id: 'r3', reportName: 'Pre-authorization SLA report', periodLabel: 'April 2026', status: 'running', storageUrl: null, updatedAt: null },
    ]);
    await i18n.changeLanguage('ar');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const renderReports = () =>
    render(
      <MemoryRouter>
        <InsuranceReports />
      </MemoryRouter>
    );

  it('shows the KPIs, category headings, counts and rows in Arabic', () => {
    renderReports();
    const main = within(screen.getByRole('main'));
    const kpi = (label: string) => within(main.getByText(label).closest('article') as HTMLElement);
    expect(kpi('إجمالي التقارير').getByText('٣')).toBeInTheDocument();
    expect(kpi('التقارير الجاهزة').getByText('١ قيد الإعداد · ١ فشل')).toBeInTheDocument();
    expect(main.getByText('قيمة المطالبات')).toBeInTheDocument();
    expect(main.getByText('المبلغ المعرّض لخطر الاحتيال')).toBeInTheDocument();
    expect(main.getByRole('heading', { name: 'التقارير التنظيمية' })).toBeInTheDocument();
    expect(main.getByText('تقريران في هذه الفئة')).toBeInTheDocument();
    expect(main.getByRole('heading', { name: 'التقارير التشغيلية' })).toBeInTheDocument();
    expect(main.getByText('تقرير واحد في هذه الفئة')).toBeInTheDocument();
    expect(main.getByText('جاهز')).toBeInTheDocument();
    expect(main.getByText(/^آخر تحديث .*ديسمبر/)).toBeInTheDocument();
    expect(main.getAllByRole('button', { name: 'الملف غير متاح بعد' })).toHaveLength(3);
    expect(main.queryByText(/Reports|reports in this category|Total|Ready|Claims value|Fraud exposure|running|failed|Download/)).not.toBeInTheDocument();
  });

  it('words the empty state in Arabic', () => {
    mockReports([]);
    renderReports();
    expect(screen.getByText('لا توجد تقارير بعد.')).toBeInTheDocument();
  });

  it('uses logical classes only (no left / right) in the page content', () => {
    renderReports();
    const physical = /(^|\s)(rtl:)?(text-left|text-right|[mp][lr]-\S+|left-\S+|right-\S+|border-[lr](-\S+)?|rounded-[lr](-\S+)?)(?=\s|$)/;
    const offenders = [...screen.getByRole('main').querySelectorAll<HTMLElement>('[class]')]
      .map((element) => element.getAttribute('class') ?? '')
      .filter((cls) => physical.test(cls));
    expect(offenders).toEqual([]);
  });
});

describe('Settings page in Arabic (QA-373)', () => {
  const mockSettings = (settings: unknown[]) =>
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data,
        profile: {
          displayName: 'QA Insurer', arabicName: 'شركة التأمين', regulatorName: 'DHA', activeMembers: 10, officerName: 'Ahmed Saleh', officerTitle: 'Claims lead',
          slaTargetStandardHours: 24, slaTargetUrgentHours: null,
        },
        settings,
      } as never,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

  beforeEach(async () => {
    mockSettings([
      { id: 's1', settingKey: 'urgent_preauth_sla_alerts', title: 'Urgent pre-auth SLA alerts', description: 'd', enabled: true },
      { id: 's2', settingKey: 'provider_cost_outlier_alerts', title: 'Provider cost outlier alerts', description: 'd', enabled: false },
      { id: 's3', settingKey: 'ai_fraud_detection', title: 'AI fraud detection', description: 'd', enabled: true },
    ]);
    await i18n.changeLanguage('ar');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const renderSettings = () =>
    render(
      <MemoryRouter>
        <InsuranceSettings />
      </MemoryRouter>
    );

  it('shows the profile card, category headings, counts and states in Arabic', () => {
    renderSettings();
    const main = within(screen.getByRole('main'));
    expect(main.getByText('أهداف مدة الاستجابة')).toBeInTheDocument();
    // QA-616 (Q5): the pre-authorization response targets by request type.
    expect(main.getByText('الأهداف المعتادة، أو أهدافكم الأقصر')).toBeInTheDocument();
    expect(main.getByTestId('settings-target-outpatient')).toHaveTextContent('عيادات خارجية مجدولة: ٦ س');
    expect(main.getByTestId('settings-target-inpatient')).toHaveTextContent('تنويم مجدول: ٢٤ س');
    expect(main.getByTestId('settings-target-emergency')).toHaveTextContent('طوارئ: فورًا');
    expect(main.getByText(/^جهة الاتصال لدى شركة التأمين:/)).toBeInTheDocument();
    expect(main.getByRole('heading', { name: 'التنبيهات والإشعارات' })).toBeInTheDocument();
    expect(main.getByText('خياران')).toBeInTheDocument();
    expect(main.getByRole('heading', { name: 'الذكاء الاصطناعي والأتمتة' })).toBeInTheDocument();
    expect(main.getByText('خيار واحد')).toBeInTheDocument();
    expect(main.getAllByTestId('setting-state').map((el) => el.textContent)).toEqual(['مفعّل', 'غير مفعّل', 'مفعّل']);
    expect(main.queryByText(/SLA Targets|Standard|Urgent:|Officer|preference|Alerts & Notifications|AI & Automation|Not active/)).not.toBeInTheDocument();
  });

  it('words the empty state in Arabic', () => {
    mockSettings([]);
    renderSettings();
    expect(screen.getByText('لا توجد إعدادات بعد.')).toBeInTheDocument();
  });

  it('uses logical classes only (no left / right) in the page content', () => {
    renderSettings();
    const physical = /(^|\s)(rtl:)?(text-left|text-right|[mp][lr]-\S+|left-\S+|right-\S+|border-[lr](-\S+)?|rounded-[lr](-\S+)?)(?=\s|$)/;
    const offenders = [...screen.getByRole('main').querySelectorAll<HTMLElement>('[class]')]
      .map((element) => element.getAttribute('class') ?? '')
      .filter((cls) => physical.test(cls));
    expect(offenders).toEqual([]);
  });
});

describe('Insurance frame in Arabic and right-to-left (QA-379)', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 21:30 UTC on 2 Dec is already 3 Dec in Dubai (the tests run in New York time).
    vi.setSystemTime(new Date('2026-12-02T21:30:00.000Z'));
    vi.mocked(useInsurancePortal).mockReturnValue({ data, loading: false, error: null, refetch: vi.fn() });
    await i18n.changeLanguage('ar');
  });

  afterEach(async () => {
    vi.useRealTimers();
    await i18n.changeLanguage('en');
  });

  const renderDashboard = () =>
    render(
      <MemoryRouter initialEntries={['/insurance/dashboard']}>
        <InsurancePortal />
      </MemoryRouter>
    );

  it('words the menu, titles, banner and counts in Arabic, with today in Dubai', () => {
    renderDashboard();
    const header = within(screen.getByRole('banner'));
    expect(header.getByText('لوحة تحكم التأمين')).toBeInTheDocument();
    expect(header.getByText(/· ٣ ديسمبر ٢٠٢٦$/)).toBeInTheDocument();
    expect(header.getByText('راجِع الآن')).toBeInTheDocument();
    expect(header.getByText('تنبيه احتيال واحد')).toBeInTheDocument();
    expect(header.getByRole('button', { name: 'فتح إعدادات التأمين' })).toBeInTheDocument();
    for (const label of ['لوحة التحكم', 'الموافقات المسبقة', 'المطالبات', 'الأعضاء', 'كشف الاحتيال', 'تحليلات المخاطر', 'شبكة مقدّمي الخدمة', 'التقارير', 'الإعدادات']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${label}`) }).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('بوابة التأمين')).toBeInTheDocument();
    expect(screen.getByText('الرئيسية')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'طي القائمة الجانبية' })).toBeInTheDocument();
    expect(screen.getByText('تنبيه احتيال مفتوح')).toBeInTheDocument();
    expect(screen.queryByText(/Insurance Portal|Insurance Dashboard|Review Now|Fraud Alert|pending review|overdue|^MAIN$|INTELLIGENCE|ADMIN/)).not.toBeInTheDocument();
  });

  it('uses logical classes only (no left / right) in the whole frame, and flips the arrows', () => {
    const { container } = renderDashboard();
    const physical = /(^|\s)(rtl:)?(text-left|text-right|[mp][lr]-\S+|left-\S+|right-\S+|border-[lr](-\S+)?|rounded-[lr](-\S+)?)(?=\s|$)/;
    const offenders = [...container.querySelectorAll<Element>('[class]')]
      .filter((element) => !element.closest('main'))
      .map((element) => element.getAttribute('class') ?? '')
      .filter((cls) => physical.test(cls));
    expect(offenders).toEqual([]);
    const arrow = screen.getByRole('button', { name: 'طي القائمة الجانبية' }).querySelector('svg');
    expect(arrow?.getAttribute('class')).toContain('rtl:rotate-180');
  });
});

describe('Insurance dashboard layout works right-to-left (QA-331)', () => {
  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({ data, loading: false, error: null, refetch: vi.fn() });
  });

  it('uses logical classes only (no left / right) in the dashboard content', () => {
    renderDashboard();
    const physical = /(^|\s)(rtl:)?(text-left|text-right|[mp][lr]-\S+|left-\S+|right-\S+|border-[lr](-\S+)?|rounded-[lr](-\S+)?)(?=\s|$)/;
    const offenders = [...screen.getByRole('main').querySelectorAll<HTMLElement>('[class]')]
      .map((element) => element.getAttribute('class') ?? '')
      .filter((cls) => physical.test(cls));
    expect(offenders).toEqual([]);
  });
});

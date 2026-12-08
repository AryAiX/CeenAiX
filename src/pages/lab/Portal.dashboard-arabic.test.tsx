import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn(), useLabUnreadNotifications: vi.fn(() => 0) };
});

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { LabDashboard } from './Portal';
import { labCriticalValue, labEquipment, labImagingStudy, labPortalData, labSample } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const renderDashboard = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [labSample({ id: 's1', patientAge: 40, patientGender: 'female' })],
      criticalValues: [labCriticalValue({ id: 'c1', status: 'pending' })],
      imagingStudies: [labImagingStudy({ id: 'i1', status: 'scanning' })],
      equipment: [
        labEquipment({ id: 'e1', department: 'laboratory', name: 'Roche Cobas c 503 Chemistry Analyzer', status: 'maintenance' }),
        labEquipment({ id: 'e2', department: 'radiology', name: 'Siemens Magnetom Vida 3T MRI', status: 'online' }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter initialEntries={['/lab/dashboard']}>
      <Routes>
        <Route path="/lab/dashboard" element={<LabDashboard />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Lab dashboard in Arabic (QA-395)', () => {
  it('has no English labels left', async () => {
    await i18n.changeLanguage('ar');
    const page = renderDashboard();

    for (const english of ['LABORATORY', 'RADIOLOGY', 'Lab Queue', 'Imaging Queue', 'View All', ' tests', 'Equipment', 'samples ·', 'studies ·']) {
      expect(page).not.toHaveTextContent(english);
    }
    expect(page).toHaveTextContent('قائمة انتظار المختبر');
    expect(page).toHaveTextContent('عينة واحدة · ١ نشطة');
    expect(page).toHaveTextContent('فحص واحد');
    expect(page).toHaveTextContent('قائمة انتظار الأشعة');
    expect(page).toHaveTextContent('دراسة واحدة · ١ قيد التصوير');
  });

  it('uses logical classes only', async () => {
    await i18n.changeLanguage('ar');
    const page = renderDashboard();

    expect(page.querySelector('.text-left, .text-right, [class*=" ml-"], [class*=" mr-"], [class*="-right-"], [class*="-left-"], .border-r, .border-l')).toBeNull();
    const tracked = [...page.querySelectorAll('*')]
      .map((node) => node.getAttribute('class') ?? '')
      .filter((name) => name.includes('tracking-['));
    expect(tracked.length).toBeGreaterThan(0);
    expect(tracked.filter((name) => !name.includes('rtl:tracking-normal'))).toEqual([]);
  });

  it('shows full equipment names with a text status', () => {
    const page = renderDashboard();

    const lab = within(page).getByTestId('dashboard-equipment-laboratory');
    expect(lab).toHaveTextContent('Roche Cobas c 503 Chemistry Analyzer');
    expect(lab).toHaveTextContent('Maintenance');
    expect(lab).not.toHaveTextContent('🔄');
    expect(within(page).getByTestId('dashboard-equipment-radiology')).toHaveTextContent('Siemens Magnetom Vida 3T MRIOnline');
  });

  it('links each department to its own equipment page', () => {
    const page = renderDashboard();

    fireEvent.click(within(page).getByRole('button', { name: 'Imaging equipment →' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/lab/imaging/equipment');
  });

  it('shows the equipment status in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderDashboard();

    expect(within(page).getByTestId('dashboard-equipment-laboratory')).toHaveTextContent('صيانة');
    expect(within(page).getByRole('button', { name: 'أجهزة المختبر ←' })).toBeInTheDocument();
  });
});

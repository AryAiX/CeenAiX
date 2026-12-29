import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../hooks', () => ({ useImagingStudies: vi.fn(), markDoctorImagingStudyReviewed: vi.fn() }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'doctor-1' } }) }));

import { useImagingStudies } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { DoctorImaging } from './Imaging';

const study = {
  id: 'study-1',
  accession: 'ACC-1',
  patientId: 'patient-1',
  doctorId: 'doctor-1',
  patientName: 'Test Patient',
  doctorName: 'Dr Demo',
  clinicName: 'Demo Clinic',
  modality: 'CT',
  studyName: 'Chest CT',
  priority: 'routine',
  status: 'report_pending',
  room: null,
  scheduledAt: '2026-11-18T08:00:00Z',
  releasedAt: null,
  reviewedAt: null,
  findings: null,
  impression: null,
  recommendations: null,
  reportStatus: null,
  alerts: [],
  isDeleted: false,
};
let answer: { data: unknown; error: unknown };

const openReport = async (button: string) => {
  render(
    <MemoryRouter>
      <DoctorImaging />
    </MemoryRouter>
  );
  expect(supabase.rpc).not.toHaveBeenCalled();
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: button })));
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  answer = { data: { url: 'https://pacs.lab.test/1', updated_at: null, can_edit: false, addresses: [] }, error: null };
  vi.mocked(supabase.rpc).mockReset();
  vi.mocked(supabase.rpc).mockImplementation((() => Promise.resolve(answer)) as never);
  vi.mocked(useImagingStudies).mockReturnValue({ data: [study], loading: false, error: null, refetch: vi.fn() } as never);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Doctor opens the images (QA-641, B-L09)', () => {
  it('has the button in the opened study, also before the report is released', async () => {
    await openReport('View report');
    expect(supabase.rpc).toHaveBeenCalledWith('imaging_viewer_link', { p_study_id: 'study-1' });
    const link = screen.getByRole('link', { name: 'Open images' });
    expect(link).toHaveAttribute('href', 'https://pacs.lab.test/1');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('textbox', { name: /Link to this study/ })).not.toBeInTheDocument();
  });

  it.each([
    ['there is no link', null],
    ['the link is not https', 'javascript:alert(1)'],
  ])('shows no button when %s', async (_name, url) => {
    answer = { data: { url, updated_at: null, can_edit: false, addresses: [] }, error: null };
    await openReport('View report');
    expect(screen.queryByRole('link', { name: 'Open images' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says when the link could not be loaded', async () => {
    answer = { data: null, error: null };
    await openReport('View report');
    expect(screen.getByRole('alert')).toHaveTextContent("The image link couldn't be loaded.");
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await openReport(i18n.t('doctor.imaging.viewReport'));
    expect(screen.getByRole('link', { name: 'فتح الصور' })).toBeInTheDocument();
  });
});

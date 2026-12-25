import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabRadiologyReports } from './Portal';
import { labImagingStudy, labPortalData } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);
const link = { url: null as string | null, updated_at: null, can_edit: true, addresses: ['pacs.lab.test'] };
let loadAnswer: { data: unknown; error: unknown };
let saveAnswer: (args: Record<string, unknown>) => { data: unknown; error: unknown };

const renderReports = async () => {
  const study = labImagingStudy();
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ imagingStudies: [study] }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabRadiologyReports />
    </MemoryRouter>
  );
  await act(async () => undefined);
  return study;
};
const card = () => screen.getByRole('region', { name: 'Images' });
const field = () => screen.getByLabelText('Link to this study in your image system (PACS)');
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const click = (name: string) => act(async () => void fireEvent.click(within(card()).getByRole('button', { name })));
const saves = () => rpcMock.mock.calls.filter(([name]) => name === 'lab_set_imaging_viewer_link').map(([, args]) => args);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  loadAnswer = { data: link, error: null };
  saveAnswer = (args) => ({ data: { ...link, url: args.p_url }, error: null });
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string, args: Record<string, unknown>) =>
    Promise.resolve(
      name === 'imaging_viewer_link' ? loadAnswer : name === 'lab_set_imaging_viewer_link' ? saveAnswer(args) : { data: null, error: null }
    )) as never);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab image viewer link (QA-641, B-L09)', () => {
  it('is hidden until an address is allowed for the lab', async () => {
    loadAnswer = { data: { ...link, addresses: [] }, error: null };
    const study = await renderReports();
    expect(rpcMock).toHaveBeenCalledWith('imaging_viewer_link', { p_study_id: study.id });
    expect(screen.queryByRole('region', { name: 'Images' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open images' })).not.toBeInTheDocument();
  });

  it('saves a link, then opens it in a new tab', async () => {
    const study = await renderReports();
    expect(card()).toHaveTextContent('Allowed addresses: pacs.lab.test');
    expect(within(card()).queryByRole('link')).not.toBeInTheDocument();
    type(' https://pacs.lab.test/v?StudyInstanceUIDs=1.2.3 ');
    await click('Save link');
    expect(saves()).toEqual([{ p_study_id: study.id, p_url: 'https://pacs.lab.test/v?StudyInstanceUIDs=1.2.3' }]);
    expect(within(card()).getByRole('status')).toHaveTextContent('Image link saved.');
    const open = within(card()).getByRole('link', { name: 'Open images' });
    expect(open).toHaveAttribute('href', 'https://pacs.lab.test/v?StudyInstanceUIDs=1.2.3');
    expect(open).toHaveAttribute('target', '_blank');
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('removes a link', async () => {
    loadAnswer = { data: { ...link, url: 'https://pacs.lab.test/1' }, error: null };
    const study = await renderReports();
    await click('Remove link');
    expect(saves()).toEqual([{ p_study_id: study.id, p_url: null }]);
    expect(within(card()).queryByRole('link')).not.toBeInTheDocument();
    expect(field()).toHaveValue('');
  });

  it.each([
    ['The viewer link must start with an allowed address.', "This address isn't allowed for your lab."],
    ['The viewer link has a login token.', 'Remove the login token or password from the link.'],
    ['The viewer link has patient details.', "Remove the patient's name or ID from the link."],
    ['The viewer link is not valid.', "This link isn't valid."],
  ])('explains a refusal: %s', async (message, text) => {
    saveAnswer = () => ({ data: null, error: { message } });
    await renderReports();
    type('https://pacs.lab.test/x');
    await click('Save link');
    expect(within(card()).getByRole('alert')).toHaveTextContent(text);
    expect(field()).toHaveValue('https://pacs.lab.test/x');
    expect(within(card()).queryByRole('link')).not.toBeInTheDocument();
  });

  it('a link that does not come back as sent is not shown as saved', async () => {
    saveAnswer = () => ({ data: link, error: null });
    await renderReports();
    type('https://pacs.lab.test/x');
    await click('Save link');
    expect(within(card()).getByRole('alert')).toBeInTheDocument();
    expect(within(card()).queryByRole('status')).not.toBeInTheDocument();
  });

  it('a failed load is a plain message, never "no link"', async () => {
    loadAnswer = { data: null, error: { message: 'permission denied for function imaging_viewer_link' } };
    await renderReports();
    expect(screen.getByRole('alert')).toHaveTextContent("The image link couldn't be loaded.");
    expect(document.body).not.toHaveTextContent('permission denied');
    loadAnswer = { data: link, error: null };
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(card()).toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await renderReports();
    const region = screen.getByRole('region', { name: 'الصور' });
    expect(region).toHaveTextContent('العناوين المسموح بها:');
    expect(within(region).getByRole('button', { name: 'حفظ الرابط' })).toBeInTheDocument();
  });
});

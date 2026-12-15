import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getPatientDocumentSignedUrl,
  recordPatientDocumentShare,
  softDeletePatientDocument,
  usePatientDocumentVault,
  usePatientInsurance,
  usePatientLabResults,
  usePatientPrescriptions,
} from '../../hooks';
import i18n from '../../i18n';
import { useAuth } from '../../lib/auth-context';
import { PatientDocuments } from './Documents';

vi.mock('../../hooks', () => ({
  getPatientDocumentSignedUrl: vi.fn(),
  recordPatientDocumentShare: vi.fn(),
  setPatientDocumentCareTeamAccess: vi.fn(),
  softDeletePatientDocument: vi.fn(),
  uploadPatientDocument: vi.fn(),
  usePatientDocumentVault: vi.fn(),
  usePatientInsurance: vi.fn(),
  usePatientLabResults: vi.fn(),
  usePatientPrescriptions: vi.fn(),
}));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));

const RAW = 'Object not found (storage 404)';

const vaultDoc = {
  id: 'vault-1',
  patientId: 'patient-1',
  uploadedBy: 'patient-1',
  bucketId: 'documents',
  storagePath: 'patient-1/blood-test.pdf',
  originalFileName: 'blood-test.pdf',
  title: 'Blood test scan',
  description: null,
  category: 'upload',
  mimeType: 'application/pdf',
  fileSizeBytes: 2048,
  sourceKind: 'patient_upload',
  sourceRecordId: null,
  allowCareTeamAccess: false,
  createdAt: '2026-12-10T08:00:00Z',
  updatedAt: '2026-12-10T08:00:00Z',
};

const ok = (data: unknown) => ({ data, loading: false, error: null, refetch: vi.fn() });

function setDocumentSources(vaultError: string | null = null) {
  vi.mocked(usePatientLabResults).mockReturnValue(ok([]) as never);
  vi.mocked(usePatientPrescriptions).mockReturnValue(ok([]) as never);
  vi.mocked(usePatientInsurance).mockReturnValue(ok({ plans: [] }) as never);
  vi.mocked(usePatientDocumentVault).mockReturnValue({ ...ok(vaultError ? [] : [vaultDoc]), error: vaultError } as never);
}

function renderPage() {
  return render(
    <MemoryRouter>
      <PatientDocuments />
    </MemoryRouter>
  );
}

async function openDetails() {
  const user = userEvent.setup();
  await user.click((await screen.findAllByText('Blood test scan'))[0]);
  return { user, sheet: await screen.findByRole('dialog') };
}

describe('PatientDocuments plain error messages (QA-558)', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('shows a plain message when documents cannot load', async () => {
    setDocumentSources('permission denied for table patient_document_files');
    renderPage();

    expect(await screen.findByText(/Some of your documents could not be loaded/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');
    expect(consoleError).toHaveBeenCalled();
  });

  it('shows a plain message when a document cannot open', async () => {
    setDocumentSources();
    vi.mocked(getPatientDocumentSignedUrl).mockRejectedValue(new Error(RAW));
    renderPage();

    const { user, sheet } = await openDetails();
    await user.click(within(sheet).getByRole('button', { name: /View/ }));

    expect(await screen.findByText(/Unable to open document\./)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('Object not found');
  });

  it('shows a plain message when a document cannot be removed', async () => {
    setDocumentSources();
    vi.mocked(softDeletePatientDocument).mockRejectedValue(new Error(RAW));
    renderPage();

    const { user, sheet } = await openDetails();
    await user.click(within(sheet).getByRole('button', { name: /Remove/ }));
    const dialogs = await screen.findAllByRole('dialog');
    await user.click(within(dialogs[dialogs.length - 1]).getByRole('button', { name: 'Remove' }));

    expect(await screen.findByText(/Unable to remove document\./)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('Object not found');
  });
});

describe('PatientDocuments share wording (QA-559)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    setDocumentSources();
    vi.mocked(getPatientDocumentSignedUrl).mockResolvedValue('https://files.example/signed');
    vi.mocked(recordPatientDocumentShare).mockResolvedValue(undefined as never);
  });

  const openShareWindow = async () => {
    renderPage();
    const { user, sheet } = await openDetails();
    await user.click(within(sheet).getByRole('button', { name: /Share/ }));
    const dialogs = await screen.findAllByRole('dialog');
    return { user, dialog: dialogs[dialogs.length - 1] };
  };

  it('says plainly that anyone with the link can open and download the file for 1 hour', async () => {
    const { dialog } = await openShareWindow();

    expect(within(dialog).getByRole('radio', { name: 'Copy text' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Anyone with the link can open and download this file for 1 hour.');
    expect(dialog).not.toHaveTextContent('view-only');
    expect(dialog).not.toHaveTextContent('Secure link');
  });

  it('says the copy failed instead of "shared" when the clipboard refuses', async () => {
    const { user, dialog } = await openShareWindow();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));

    await user.click(within(dialog).getByRole('button', { name: 'Share' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't copy the details. Please try again, or use Email or WhatsApp.");
    expect(screen.queryByText('Document shared!')).not.toBeInTheDocument();
  });
});

describe('PatientDocuments shared text language (QA-560)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    setDocumentSources();
    vi.mocked(getPatientDocumentSignedUrl).mockResolvedValue('https://files.example/signed');
    vi.mocked(recordPatientDocumentShare).mockResolvedValue(undefined as never);
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const copiedText = async (shareLabel: string) => {
    renderPage();
    const user = userEvent.setup();
    await user.click((await screen.findAllByText('Blood test scan'))[0]);
    const sheet = await screen.findByRole('dialog');
    await user.click(within(sheet).getByRole('button', { name: new RegExp(shareLabel) }));
    const dialogs = await screen.findAllByRole('dialog');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    await user.click(within(dialogs[dialogs.length - 1]).getByRole('button', { name: shareLabel }));
    return String(writeText.mock.calls[0]?.[0] ?? '');
  };

  it('copies English labels on the English page', async () => {
    await i18n.changeLanguage('en');
    const text = await copiedText('Share');
    expect(text).toContain('Issued by: Uploaded by patient');
    expect(text).toContain('File link (works for 1 hour): https://files.example/signed');
  });

  it('copies Arabic labels on the Arabic page', async () => {
    await i18n.changeLanguage('ar');
    const text = await copiedText(i18n.t('patient.documents.share'));
    expect(text).toContain('صادر عن:');
    expect(text).toContain('رابط الملف (يعمل لمدة ساعة واحدة): https://files.example/signed');
    expect(text).not.toMatch(/Issued by|Secure link|Contents/);
  });
});

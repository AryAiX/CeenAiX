import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../components/Navigation', () => ({ Navigation: () => null }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'patient-1' }, role: 'patient' }) }));
vi.mock('../../hooks/use-patient-prescriptions', () => ({ usePatientPrescriptions: vi.fn(), markPatientPrescriptionPickedUp: vi.fn() }));
vi.mock('../../hooks/use-patient-primary-insurance', () => ({
  usePatientPrimaryInsurance: () => ({ data: null, loading: false, error: null, refetch: vi.fn() }),
}));
vi.mock('../../hooks/use-patient-dashboard-alert', () => ({
  usePatientDashboardAlert: () => ({ data: [], loading: false, error: null, refetch: vi.fn() }),
}));

import { usePatientPrescriptions } from '../../hooks/use-patient-prescriptions';
import i18n from '../../i18n';
import { REMINDERS_STATUS_EVENT } from '../../lib/phone-reminders';
import { supabase } from '../../lib/supabase';
import { PatientPrescriptions } from './Prescriptions';

const item = (id: string, medication_name: string, medication_name_ar: string, frequency: string) => ({
  id,
  prescription_id: 'rx-1',
  medication_name,
  medication_name_ar,
  dosage: '50 mg',
  frequency,
  duration: '30 days',
  quantity: 30,
  instructions: null,
  is_dispensed: true,
});
const prescriptions = [
  {
    id: 'rx-1',
    patient_id: 'patient-1',
    status: 'active',
    prescribed_at: '2026-12-10T05:15:00Z',
    doctorName: 'Test Doctor',
    doctorSpecialty: null,
    pharmacyStatus: 'not_sent',
    pharmacyName: null,
    items: [item('item-1', 'Losartan', 'لوسارتان', 'Once daily'), item('item-2', 'Metformin', 'ميتفورمين', 'Twice daily')],
  },
];

type Row = { prescription_item_id: string; dose_number: number; remind_at: string; is_paused: boolean };
let stored: Row[];
let loadError: { message: string } | null;
let writeResult: { data: unknown; error: unknown };
const upserts = vi.fn();
const deletes = vi.fn();

const postMessage = vi.fn();
const inApp = (medicineReminders?: boolean) => {
  window.ReactNativeWebView = { postMessage };
  window.CeenAiXApp = { platform: 'ios', medicineReminders };
};
const phoneSays = (permission: string) =>
  act(() => {
    window.dispatchEvent(new CustomEvent(REMINDERS_STATUS_EVENT, { detail: { permission, scheduled: 1 } }));
  });

const open = async () => {
  render(
    <MemoryRouter initialEntries={['/patient/prescriptions?tab=reminders']}>
      <PatientPrescriptions />
    </MemoryRouter>
  );
  return screen.findAllByTestId('reminder-row');
};

beforeEach(() => {
  stored = [{ prescription_item_id: 'item-2', dose_number: 2, remind_at: '21:30:00', is_paused: false }];
  loadError = null;
  writeResult = { data: [{ prescription_item_id: 'x' }], error: null };
  vi.stubEnv('VITE_PHONE_REMINDERS_ENABLED', 'true');
  vi.mocked(usePatientPrescriptions).mockReturnValue({
    data: prescriptions,
    loading: false,
    error: null,
    refetch: vi.fn(),
  } as never);
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    if (table !== 'medication_reminders') return createSupabaseQueryBuilder({ data: [], error: null });
    const builder = createSupabaseQueryBuilder({ data: loadError ? null : stored, error: loadError });
    builder.delete = vi.fn(() => {
      const query = createSupabaseQueryBuilder(writeResult as never);
      deletes(query);
      return query;
    });
    return Object.assign(builder, {
      upsert: vi.fn((row: Row, options: unknown) => {
        upserts(row, options);
        return createSupabaseQueryBuilder(writeResult as never);
      }),
    });
  }) as never);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  delete window.ReactNativeWebView;
  delete window.CeenAiXApp;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Medicine reminders (QA-631)', () => {
  it('shows what is saved: a dose without a saved reminder is off, not "Active"', async () => {
    const rows = await open();

    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent(/8:00 AM.*Suggested.*Losartan.*Off/);
    expect(rows[1]).toHaveTextContent(/8:00 AM.*Suggested.*Metformin.*Off/);
    expect(rows[2]).toHaveTextContent(/9:30 PM.*Metformin.*On/);
    expect(document.body).not.toHaveTextContent(/App ✓|SMS|WhatsApp|inferred/);
    expect(screen.getByText('1 reminder on · Active medications: 2')).toBeInTheDocument();
  });

  it('turning one on lets the patient set the time first, then saves it', async () => {
    const rows = await open();

    fireEvent.click(within(rows[0]).getByRole('button', { name: /^Turn on: Losartan/ }));
    expect(upserts).not.toHaveBeenCalled();
    const time = within(rows[0]).getByLabelText('Reminder time for Losartan');
    expect(time).toHaveValue('08:00');
    fireEvent.change(time, { target: { value: '' } });
    expect(within(rows[0]).getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(time, { target: { value: '07:15' } });
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(rows[0]).toHaveTextContent(/7:15 AM.*Losartan.*On/));
    expect(upserts).toHaveBeenCalledWith(
      { patient_id: 'patient-1', prescription_item_id: 'item-1', dose_number: 1, remind_at: '07:15', is_paused: false },
      { onConflict: 'patient_id,prescription_item_id,dose_number' }
    );
  });

  it('pause and a new time are saved, and a new time keeps it paused', async () => {
    const rows = await open();

    fireEvent.click(within(rows[2]).getByRole('button', { name: /^Pause/ }));
    await waitFor(() => expect(rows[2]).toHaveTextContent('Paused'));
    expect(upserts).toHaveBeenLastCalledWith(expect.objectContaining({ dose_number: 2, is_paused: true }), expect.anything());

    fireEvent.click(within(rows[2]).getByRole('button', { name: /^Edit time/ }));
    fireEvent.change(within(rows[2]).getByLabelText('Reminder time for Metformin'), { target: { value: '22:00' } });
    fireEvent.click(within(rows[2]).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(rows[2]).toHaveTextContent(/10:00 PM.*Paused/));
    expect(upserts).toHaveBeenLastCalledWith(
      expect.objectContaining({ remind_at: '22:00', is_paused: true }),
      expect.anything()
    );
  });

  it('delete removes only that reminder, and can be undone', async () => {
    const rows = await open();

    fireEvent.click(within(rows[2]).getByRole('button', { name: /^Delete/ }));
    const undo = await within(rows[2]).findByRole('button', { name: /^Undo delete/ });
    expect(rows[2]).toHaveTextContent('Off');
    const query = deletes.mock.calls[0][0];
    expect(query.eq.mock.calls).toEqual([
      ['patient_id', 'patient-1'],
      ['prescription_item_id', 'item-2'],
      ['dose_number', 2],
    ]);
    fireEvent.click(undo);
    await waitFor(() => expect(rows[2]).toHaveTextContent(/9:30 PM.*On/));
  });

  it('says so when a change was not saved, and shows the old state', async () => {
    writeResult = { data: [], error: null };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const rows = await open();

    fireEvent.click(within(rows[2]).getByRole('button', { name: /^Pause/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent("The reminder wasn't changed");
    expect(rows[2]).toHaveTextContent('On');
  });

  it('a failed load says so instead of showing every reminder as off', async () => {
    loadError = { message: 'raw database text' };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <MemoryRouter initialEntries={['/patient/prescriptions?tab=reminders']}>
        <PatientPrescriptions />
      </MemoryRouter>
    );

    expect(await screen.findByRole('alert')).toHaveTextContent("Your reminders couldn't be loaded.");
    expect(screen.queryByTestId('reminder-row')).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('raw database text');
    loadError = null;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByTestId('reminder-row')).toHaveLength(3);
  });

  it('is honest about where it rings: browser, old app, phone notifications off, ready', async () => {
    await open();
    expect(screen.getByText(/Nothing rings in this browser/)).toBeInTheDocument();

    act(() => inApp());
    phoneSays('granted');
    expect(screen.getByText('Update the CeenAiX app to get reminders on this phone.')).toBeInTheDocument();

    act(() => inApp(true));
    phoneSays('denied');
    fireEvent.click(screen.getByRole('button', { name: 'Open phone settings' }));
    expect(JSON.parse(postMessage.mock.lastCall?.[0])).toEqual({ type: 'ceenaix:open-notification-settings' });

    phoneSays('granted');
    expect(screen.getByText(/This phone will remind you every day, even without internet/)).toBeInTheDocument();
  });

  it('gives the phone the new times after a change, with no medicine name', async () => {
    inApp(true);
    const rows = await open();
    fireEvent.click(within(rows[2]).getByRole('button', { name: /^Pause/ }));

    await waitFor(() => expect(postMessage).toHaveBeenCalled());
    const message = postMessage.mock.lastCall?.[0] as string;
    expect(JSON.parse(message)).toEqual({ type: 'ceenaix:medicine-reminders', times: ['21:30'], language: 'en' });
    expect(message).not.toMatch(/Metformin|Losartan/);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const rows = await open();

    expect(screen.getByRole('heading', { name: 'تذكيرات الأدوية' })).toBeInTheDocument();
    expect(rows[2]).toHaveTextContent(/٩:٣٠ م.*ميتفورمين.*مفعّل/);
    expect(within(rows[0]).getByRole('button', { name: /^تفعيل: لوسارتان/ })).toBeInTheDocument();
    expect(screen.getByText('تذكير واحد مفعّل · الأدوية الحالية: ٢')).toBeInTheDocument();
  });
});

describe('Medicine reminders before the app version that rings is released (QA-648)', () => {
  beforeEach(() => vi.stubEnv('VITE_PHONE_REMINDERS_ENABLED', ''));

  it.each([
    ['the current phone app', true],
    ['a browser', false],
  ])('in %s they are coming soon: no update to install, nothing to turn on', async (_place, app) => {
    if (app) inApp();
    const rows = await open();

    expect(screen.getByText(/Phone reminders are coming soon\. Until then nothing will ring/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Update the CeenAiX app|Reminders ring on your phone|rings every day/);
    expect(screen.getByText('Reminders are coming soon · Active medications: 2')).toBeInTheDocument();
    // The times stay as information; a saved reminder doesn't say "On" while nothing rings.
    expect(rows[2]).toHaveTextContent(/9:30 PM.*Metformin/);
    for (const row of rows) {
      expect(row).not.toHaveTextContent(/\b(On|Off|Paused)\b/);
      expect(within(row).queryAllByRole('button')).toHaveLength(0);
    }
  });

  it('an app version that can ring works at once, for the test build', async () => {
    inApp(true);
    const rows = await open();

    phoneSays('granted');
    expect(screen.getByText(/This phone will remind you every day/)).toBeInTheDocument();
    expect(rows[2]).toHaveTextContent('On');
    expect(within(rows[0]).getByRole('button', { name: /^Turn on: Losartan/ })).toBeInTheDocument();
  });

  it('without a medicine the page doesn\'t offer reminders either', async () => {
    vi.mocked(usePatientPrescriptions).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() } as never);
    render(
      <MemoryRouter initialEntries={['/patient/prescriptions?tab=reminders']}>
        <PatientPrescriptions />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Phone reminders are coming soon/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/you can turn on a reminder/);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await open();

    expect(screen.getByText(/تذكيرات الهاتف قادمة قريبًا/)).toBeInTheDocument();
    expect(screen.getByText('التذكيرات قادمة قريبًا · الأدوية الحالية: ٢')).toBeInTheDocument();
  });
});

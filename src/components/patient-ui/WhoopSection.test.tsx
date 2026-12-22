import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { WhoopSection } from './WhoopSection';

// QA-592: WHOOP on My Health.

vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
  },
}));

process.env.TZ = 'America/New_York';

const rpcMock = vi.mocked(supabase.rpc);
const invokeMock = vi.mocked(supabase.functions.invoke);

/** Delay for every mocked answer (the slow-answer check sets it to 50-200 ms). */
let answerDelayMs = 0;
const later = async <T,>(value: T): Promise<T> => {
  if (answerDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, answerDelayMs));
  return value;
};

let status = { enabled: true, connected: false, connected_at: null as string | null };

const day = (overrides: Record<string, unknown> = {}) => ({
  cycleId: '1000',
  start: '2026-12-19T22:00:00.000Z',
  end: '2026-12-20T22:00:00.000Z',
  timezoneOffset: '+04:00',
  scoreState: 'SCORED',
  strain: 12.5,
  averageHeartRate: 68,
  maxHeartRate: 151,
  recovery: { scoreState: 'SCORED', recoveryScore: 67, restingHeartRate: 54, hrvMs: 61.2, calibrating: false },
  sleep: {
    scoreState: 'SCORED',
    start: '2026-12-19T19:00:00.000Z',
    end: '2026-12-20T03:00:00.000Z',
    performancePercent: 88,
    asleepMs: 26_000_000,
  },
  ...overrides,
});

type InvokeAnswer = { data: unknown; error: unknown };
let invokeAnswers: Record<string, () => InvokeAnswer>;

const functionError = (code: string): InvokeAnswer => ({
  data: null,
  error: Object.assign(new Error('Edge Function returned a non-2xx status code'), {
    context: { json: async () => ({ success: false, code }) },
  }),
});

beforeEach(async () => {
  answerDelayMs = 0;
  await i18n.changeLanguage('en');
  status = { enabled: true, connected: false, connected_at: null };
  invokeAnswers = {
    start: () => ({ data: { success: true, url: 'https://api.prod.whoop.com/oauth/oauth2/auth?state=x' }, error: null }),
    data: () => ({ data: { success: true, days: [day(), day({ cycleId: '999', start: '2026-12-18T22:00:00.000Z', sleep: null, recovery: null, strain: 4.25 })] }, error: null }),
    disconnect: () => {
      status = { enabled: status.enabled, connected: false, connected_at: null };
      return { data: { success: true, disconnected: true, revoked: true }, error: null };
    },
  };
  rpcMock.mockImplementation(((fn: string) =>
    later(fn === 'whoop_connection_status' ? { data: [status], error: null } : { data: null, error: { message: 'unexpected' } })) as never);
  invokeMock.mockImplementation(((name: string, options: { body: { action: string } }) =>
    later(name === 'whoop' ? invokeAnswers[options.body.action]() : { data: null, error: new Error('unexpected') })) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const statusLoaded = () => waitFor(() => expect(rpcMock).toHaveBeenCalledWith('whoop_connection_status'));

describe('WhoopSection', () => {
  it('shows nothing while the feature flag is off for a patient who is not connected', async () => {
    status = { enabled: false, connected: false, connected_at: null };
    const { container } = render(<WhoopSection />);
    await statusLoaded();
    await new Promise((resolve) => setTimeout(resolve, answerDelayMs + 20));
    expect(container).toBeEmptyDOMElement();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('shows nothing when the status cannot be loaded', async () => {
    rpcMock.mockImplementation((() => later({ data: null, error: { message: 'boom' } })) as never);
    const { container } = render(<WhoopSection />);
    await statusLoaded();
    await new Promise((resolve) => setTimeout(resolve, answerDelayMs + 20));
    expect(container).toBeEmptyDOMElement();
  });

  it('asks for consent before sending the patient to WHOOP', async () => {
    const assign = vi.fn();
    render(<WhoopSection assign={assign} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect WHOOP' }));

    const dialog = await screen.findByRole('dialog', { name: 'Connect WHOOP' });
    expect(within(dialog).getByText(/not shared with your doctors, clinics or Ask CeenAI/)).toBeInTheDocument();
    expect(within(dialog).getByText(/do not keep a copy\. We store only the secure key/)).toBeInTheDocument();
    expect(within(dialog).getByText(/^Connecting is optional\./)).toBeInTheDocument();
    const continueButton = within(dialog).getByRole('button', { name: 'Continue to WHOOP' });
    expect(continueButton).toBeDisabled();
    // QA-597: the box starts unticked.
    expect(within(dialog).getByRole('checkbox', { name: /I agree/ })).not.toBeChecked();

    await userEvent.click(within(dialog).getByRole('checkbox', { name: /I agree/ }));
    expect(continueButton).toBeEnabled();
    await userEvent.click(continueButton);

    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://api.prod.whoop.com/oauth/oauth2/auth?state=x'));
    expect(invokeMock).toHaveBeenCalledWith('whoop', {
      body: { action: 'start', returnPath: '/patient/records', consent: { version: 'whoop-consent-2026-12-22', language: 'en' } },
    });
  });

  it('shows a plain message when WHOOP cannot be opened', async () => {
    invokeAnswers.start = () => functionError('not_available');
    const assign = vi.fn();
    render(<WhoopSection assign={assign} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect WHOOP' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('checkbox'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Continue to WHOOP' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("WHOOP isn't available right now.");
    expect(assign).not.toHaveBeenCalled();
  });

  it('shows the latest WHOOP numbers as WHOOP reports them, and the last days', async () => {
    status = { enabled: true, connected: true, connected_at: '2026-12-20T10:00:00Z' };
    render(<WhoopSection />);

    expect(await screen.findByTestId('whoop-tile-recovery')).toHaveTextContent('Recovery67%');
    expect(screen.getByTestId('whoop-tile-sleep')).toHaveTextContent('Sleep7 h 13 minSleep performance 88%');
    expect(screen.getByTestId('whoop-tile-strain')).toHaveTextContent('Strain12.5');
    expect(screen.getByTestId('whoop-tile-rhr')).toHaveTextContent('Resting heart rate54 bpm');
    expect(screen.getByTestId('whoop-tile-hrv')).toHaveTextContent('HRV61 ms');
    // Dated by the wake-up (sleep end) in Dubai time.
    expect(screen.getByText('Latest from WHOOP · Dec 20, 2026')).toBeInTheDocument();

    const rows = within(screen.getByTestId('whoop-days')).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent('Recovery: —');
    expect(rows[1]).toHaveTextContent('Sleep: —');
    expect(rows[1]).toHaveTextContent('Strain: 4.3');
    expect(screen.getByText(/not medical advice and is not shared with your doctors/)).toBeInTheDocument();
    expect(screen.queryByText(/good|poor|excellent|normal/i)).not.toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith('whoop', { body: { action: 'data' } });
  });

  it('says "Not scored yet" instead of a number while WHOOP is still scoring', async () => {
    status = { enabled: true, connected: true, connected_at: '2026-12-20T10:00:00Z' };
    invokeAnswers.data = () => ({
      data: {
        success: true,
        days: [day({ scoreState: 'PENDING_SCORE', strain: null, recovery: { scoreState: 'PENDING_SCORE', recoveryScore: null, restingHeartRate: null, hrvMs: null, calibrating: true } })],
      },
      error: null,
    });
    render(<WhoopSection />);
    expect(await screen.findByTestId('whoop-tile-recovery')).toHaveTextContent('RecoveryNot scored yetWHOOP is still calibrating');
    expect(screen.getByTestId('whoop-tile-strain')).toHaveTextContent('StrainNot scored yet');
  });

  it('asks the patient to connect again when the WHOOP connection expired', async () => {
    status = { enabled: true, connected: true, connected_at: '2026-12-20T10:00:00Z' };
    invokeAnswers.data = () => functionError('reconnect_needed');
    render(<WhoopSection />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Your WHOOP connection has expired. Please connect again.');
    await userEvent.click(screen.getByRole('button', { name: 'Connect again' }));
    expect(await screen.findByRole('dialog', { name: 'Connect WHOOP' })).toBeInTheDocument();
  });

  it('shows a plain error with Try again when WHOOP data cannot be loaded', async () => {
    status = { enabled: true, connected: true, connected_at: '2026-12-20T10:00:00Z' };
    let calls = 0;
    const ok = invokeAnswers.data;
    invokeAnswers.data = () => {
      calls += 1;
      return calls === 1 ? functionError('whoop_unreachable') : ok();
    };
    render(<WhoopSection />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("We couldn't load your WHOOP data right now.");
    expect(alert).not.toHaveTextContent(/whoop_unreachable|non-2xx/);
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('whoop-tile-recovery')).toHaveTextContent('67%');
  });

  it('disconnects only after confirming, then offers Connect again', async () => {
    status = { enabled: true, connected: true, connected_at: '2026-12-20T10:00:00Z' };
    render(<WhoopSection />);
    await screen.findByTestId('whoop-tile-recovery');

    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect WHOOP?' });
    expect(within(dialog).getByText(/Nothing from WHOOP is kept on CeenAiX/)).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith('whoop', { body: { action: 'disconnect' } });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByRole('button', { name: 'Connect WHOOP' })).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith('whoop', { body: { action: 'disconnect' } });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the confirm window open with a plain message when disconnect fails', async () => {
    status = { enabled: true, connected: true, connected_at: '2026-12-20T10:00:00Z' };
    invokeAnswers.disconnect = () => functionError('server_error');
    render(<WhoopSection />);
    await screen.findByTestId('whoop-tile-recovery');
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect WHOOP?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("We couldn't disconnect WHOOP. Please try again.");
  });

  it('flag off but connected: no data is read, and the patient can still disconnect', async () => {
    status = { enabled: false, connected: true, connected_at: '2026-12-20T10:00:00Z' };
    render(<WhoopSection />);
    expect(await screen.findByText('WHOOP is switched off for now. You can still disconnect it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('checks the connection again when the patient comes back to the app', async () => {
    render(<WhoopSection />);
    await screen.findByRole('button', { name: 'Connect WHOOP' });
    status = { enabled: true, connected: true, connected_at: '2026-12-21T07:00:00Z' };
    window.dispatchEvent(new Event('focus'));
    expect(await screen.findByTestId('whoop-tile-recovery')).toHaveTextContent('67%');
  });

  describe('Arabic', () => {
    const physicalClasses = (root: HTMLElement) =>
      Array.from(root.querySelectorAll('[class]'))
        .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
        .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));

    it('uses Arabic words and digits and only logical (start / end) classes', async () => {
      await i18n.changeLanguage('ar');
      status = { enabled: true, connected: true, connected_at: '2026-12-20T10:00:00Z' };
      render(<WhoopSection />);
      expect(await screen.findByTestId('whoop-tile-recovery')).toHaveTextContent('التعافي٦٧٪');
      expect(screen.getByTestId('whoop-tile-rhr')).toHaveTextContent('٥٤ نبضة/دقيقة');
      expect(screen.getByTestId('whoop-tile-strain')).toHaveTextContent('١٢٫٥');
      await userEvent.click(screen.getByRole('button', { name: 'إلغاء الربط' }));
      expect(physicalClasses(document.body)).toEqual([]);
    });

    it('shows the consent window in Arabic with logical classes', async () => {
      await i18n.changeLanguage('ar');
      render(<WhoopSection assign={vi.fn()} />);
      await userEvent.click(await screen.findByRole('button', { name: 'ربط WHOOP' }));
      const dialog = await screen.findByRole('dialog', { name: 'ربط WHOOP' });
      expect(dialog).toHaveTextContent('لا تتم مشاركتها مع أطبائك');
      expect(physicalClasses(document.body)).toEqual([]);

      // QA-597: the consent is recorded as Arabic.
      const agree = within(dialog).getByRole('checkbox', { name: /أوافق على ربط حسابي في WHOOP/ });
      expect(agree).not.toBeChecked();
      await userEvent.click(agree);
      await userEvent.click(within(dialog).getByRole('button', { name: 'المتابعة إلى WHOOP' }));
      await waitFor(() =>
        expect(invokeMock).toHaveBeenCalledWith('whoop', {
          body: { action: 'start', returnPath: '/patient/records', consent: { version: 'whoop-consent-2026-12-22', language: 'ar' } },
        }),
      );
    });
  });
});

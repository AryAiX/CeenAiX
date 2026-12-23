import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});
// The lab Messages page itself is tested in MessagesWorkspace.test.tsx.
vi.mock('../../components/MessagesWorkspace', () => ({
  MessagesWorkspace: ({ role }: { role: string }) => <div data-testid="messages-workspace">{role}</div>,
}));

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabMessages, LabOrders } from './Portal';
import { contactDoctorErrorKey } from './contact-doctor';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

let landedAt = '';
const Probe = () => {
  landedAt = useLocation().pathname;
  return <div data-testid="probe" />;
};

const mockOrders = (samples: ReturnType<typeof labSample>[]) =>
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });

const renderOrders = () =>
  render(
    <MemoryRouter initialEntries={['/lab/orders']}>
      <Routes>
        <Route path="/lab/orders" element={<LabOrders />} />
        <Route path="*" element={<Probe />} />
      </Routes>
    </MemoryRouter>
  );

const order = (overrides: Parameters<typeof labSample>[0] = {}) =>
  labSample({
    id: 'order-1',
    orderCode: 'LAB-20261204-0001',
    patientName: 'Test Patient Mail',
    doctorName: 'Dr Test',
    status: 'ordered',
    tests: [labSampleTest({ status: 'ordered', resultValue: null })],
    ...overrides,
  });

beforeEach(() => {
  landedAt = '';
  vi.mocked(supabase.rpc).mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('Lab orders contact doctor (QA-409)', () => {
  it('has no email link that puts the patient name in the subject', () => {
    mockOrders([order()]);
    renderOrders();
    const page = screen.getByRole('main');
    expect(within(page).getByText('Test Patient Mail')).toBeInTheDocument();
    expect(within(page).queryByRole('link', { name: /contact doctor/i })).not.toBeInTheDocument();
    expect(page.querySelector('a[href^="mailto:"]')).toBeNull();
  });
});

describe('Contact doctor sends an in-app message (QA-606)', () => {
  it('asks first, then messages the order\u2019s doctor and opens the conversation', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: 'conv-9', error: null } as never);
    mockOrders([order()]);
    renderOrders();
    fireEvent.click(screen.getByRole('button', { name: 'Contact doctor' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Message the ordering doctor' }));
    expect(dialog.getByText('Dr Test')).toBeInTheDocument();
    expect(dialog.getByText('LAB-20261204-0001')).toBeInTheDocument();
    // No patient name in the message or the dialog.
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Test Patient Mail');
    const message = dialog.getByLabelText('Message');
    expect(message).toHaveValue('About lab order LAB-20261204-0001: ');
    expect(supabase.rpc).not.toHaveBeenCalled();

    fireEvent.change(message, { target: { value: 'About lab order LAB-20261204-0001: sample haemolysed, please re-order.  ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Send message' }));

    await waitFor(() => expect(landedAt).toBe('/lab/messages/conv-9'));
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    // Only the order id: the database finds the doctor (the lab can't pick anyone else).
    expect(supabase.rpc).toHaveBeenCalledWith('lab_message_order_doctor', {
      p_lab_order_id: 'order-1',
      p_body: 'About lab order LAB-20261204-0001: sample haemolysed, please re-order.',
    });
  });

  it('can\u2019t send an empty message', () => {
    mockOrders([order()]);
    renderOrders();
    fireEvent.click(screen.getByRole('button', { name: 'Contact doctor' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Message'), { target: { value: '   ' } });
    expect(dialog.getByRole('button', { name: 'Send message' })).toBeDisabled();
  });

  it('shows a plain message and stays open when the database refuses', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: '42501', message: 'Order not found for your lab.' } } as never);
    mockOrders([order()]);
    renderOrders();
    fireEvent.click(screen.getByRole('button', { name: 'Contact doctor' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Send message' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('You can only message the doctor of an order assigned to your lab.');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Order not found for your lab.');
    expect(landedAt).toBe('');
    consoleError.mockRestore();
  });

  it('Cancel closes without sending', () => {
    mockOrders([order()]);
    renderOrders();
    fireEvent.click(screen.getByRole('button', { name: 'Contact doctor' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('is not offered when the ordering doctor is unknown', () => {
    mockOrders([order({ doctorName: null })]);
    renderOrders();
    expect(screen.queryByRole('button', { name: 'Contact doctor' })).not.toBeInTheDocument();
  });

  it('turns database reasons into plain messages', () => {
    expect(contactDoctorErrorKey({ code: 'P0001', message: 'This order has no ordering doctor to message.' })).toBe('lab.contactDoctor.noDoctor');
    expect(contactDoctorErrorKey({ code: '22023', message: 'The message is too long (2,000 characters at most).' })).toBe('lab.contactDoctor.tooLong');
    expect(contactDoctorErrorKey({ code: 'P0001', message: 'You are not a member of any lab.' })).toBe('lab.contactDoctor.noPermission');
    expect(contactDoctorErrorKey(new Error('network'))).toBe('lab.contactDoctor.failed');
  });
});

describe('Lab Messages page (QA-606)', () => {
  it('is in the lab menu and shows the lab conversations', () => {
    mockOrders([]);
    render(
      <MemoryRouter initialEntries={['/lab/messages']}>
        <LabMessages />
      </MemoryRouter>
    );
    const menuItems = screen.getAllByRole('button', { name: 'Messages' });
    expect(menuItems.some((item) => item.getAttribute('aria-current') === 'page')).toBe(true);
    expect(screen.getByRole('heading', { level: 1, name: 'Messages' })).toBeInTheDocument();
    expect(screen.getByTestId('messages-workspace')).toHaveTextContent('lab');
  });
});

describe('Contact doctor in Arabic (QA-606)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('words the button, the dialog and the opening line in Arabic', () => {
    mockOrders([order()]);
    renderOrders();
    fireEvent.click(screen.getByRole('button', { name: 'مراسلة الطبيب' }));
    const dialogElement = screen.getByRole('dialog', { name: 'مراسلة الطبيب الذي طلب الفحص' });
    expect(dialogElement).toHaveAttribute('dir', 'rtl');
    expect(within(dialogElement).getByLabelText('الرسالة')).toHaveValue('بخصوص طلب المختبر LAB-20261204-0001: ');
  });
});

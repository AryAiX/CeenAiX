import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';
import { useAuth } from '../lib/auth-context';
import { supabase } from '../lib/supabase';
import { PatientAccountSecurityBody } from './AccountSecurityPanel';

// QA-597: deleting the CeenAiX account also revokes a connected WHOOP at WHOOP (Parnia, 22 Dec 2026).
// QA-651: but only once the database says the deletion will go through (Tooraj, 29 Dec 2026).

vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
  },
}));
vi.mock('../lib/auth-context', () => ({ useAuth: vi.fn() }));

const rpcMock = vi.mocked(supabase.rpc);
const invokeMock = vi.mocked(supabase.functions.invoke);
const signOut = vi.fn(async () => undefined);

/** Every call in order: "rpc:<name>" or "invoke:<function>:<action>". */
let calls: string[];
let connected: boolean;
let statusFails: boolean;
let disconnectFails: boolean;
let canDelete: boolean | 'fails';

beforeEach(async () => {
  await i18n.changeLanguage('en');
  calls = [];
  connected = true;
  statusFails = false;
  disconnectFails = false;
  canDelete = true;
  vi.mocked(useAuth).mockReturnValue({ updatePassword: vi.fn(), signOut } as never);
  rpcMock.mockImplementation((async (fn: string) => {
    calls.push(`rpc:${fn}`);
    if (fn === 'whoop_connection_status') {
      return statusFails
        ? { data: null, error: { message: 'function whoop_connection_status does not exist' } }
        : { data: [{ enabled: true, connected, connected_at: connected ? '2026-12-20T08:00:00Z' : null }], error: null };
    }
    if (fn === 'can_delete_current_user_account') {
      return canDelete === 'fails'
        ? { data: null, error: { message: 'function can_delete_current_user_account does not exist' } }
        : { data: canDelete, error: null };
    }
    if (fn === 'delete_current_user_account') return { data: null, error: null };
    return { data: null, error: { message: 'unexpected' } };
  }) as never);
  invokeMock.mockImplementation((async (name: string, options: { body: { action: string } }) => {
    calls.push(`invoke:${name}:${options.body.action}`);
    if (disconnectFails) return { data: null, error: new Error('Failed to send a request to the Edge Function') };
    return { data: { success: true, disconnected: true, revoked: true }, error: null };
  }) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  signOut.mockClear();
});

const pressDelete = async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <PatientAccountSecurityBody />
    </MemoryRouter>,
  );
  await user.type(screen.getByPlaceholderText('Type "DELETE" to continue'), 'DELETE');
  await user.click(screen.getByRole('button', { name: 'Delete account' }));
  await user.click(screen.getByRole('button', { name: 'Confirm permanent deletion' }));
};

const deleteAccount = async () => {
  await pressDelete();
  await waitFor(() => expect(signOut).toHaveBeenCalled());
};

describe('Account deletion and WHOOP (QA-597)', () => {
  it('revokes a connected WHOOP before the account is deleted', async () => {
    await deleteAccount();
    expect(calls).toEqual(['rpc:can_delete_current_user_account', 'rpc:whoop_connection_status', 'invoke:whoop:disconnect', 'rpc:delete_current_user_account']);
  });

  it('does not call WHOOP when the patient never connected it', async () => {
    connected = false;
    await deleteAccount();
    expect(calls).toEqual(['rpc:can_delete_current_user_account', 'rpc:whoop_connection_status', 'rpc:delete_current_user_account']);
  });

  it('still deletes the account when the WHOOP revoke fails', async () => {
    disconnectFails = true;
    await deleteAccount();
    expect(calls).toEqual(['rpc:can_delete_current_user_account', 'rpc:whoop_connection_status', 'invoke:whoop:disconnect', 'rpc:delete_current_user_account']);
  });

  it('still deletes the account where WHOOP is not set up at all', async () => {
    statusFails = true;
    await deleteAccount();
    expect(calls).toEqual(['rpc:can_delete_current_user_account', 'rpc:whoop_connection_status', 'rpc:delete_current_user_account']);
  });

  it('keeps WHOOP connected when the account cannot be deleted (QA-651)', async () => {
    canDelete = false;
    await pressDelete();
    expect(await screen.findByText(/can't be deleted here because it has care records/)).toBeInTheDocument();
    expect(calls).toEqual(['rpc:can_delete_current_user_account']);
    expect(invokeMock).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('works as before where the check is not available yet (QA-651)', async () => {
    canDelete = 'fails';
    await deleteAccount();
    expect(calls).toEqual([
      'rpc:can_delete_current_user_account',
      'rpc:whoop_connection_status',
      'invoke:whoop:disconnect',
      'rpc:delete_current_user_account',
    ]);
  });
});

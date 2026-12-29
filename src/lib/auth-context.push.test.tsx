import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

const order: string[] = [];
vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      signOut: vi.fn(async () => {
        order.push('sign out');
        return { error: null };
      }),
    },
  },
}));
vi.mock('./phone-push', () => ({
  forgetPhonePush: vi.fn(async () => {
    await Promise.resolve();
    order.push('forget phone');
  }),
}));

import { AuthProvider, useAuth } from './auth-context';

const SignOut = () => {
  const { signOut } = useAuth();
  return <button onClick={() => void signOut()}>Sign out</button>;
};

it('signing out forgets this phone while the server still knows who it is (QA-632)', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  render(
    <MemoryRouter>
      <AuthProvider>
        <SignOut />
      </AuthProvider>
    </MemoryRouter>
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
  await vi.waitFor(() => expect(order).toEqual(['forget phone', 'sign out']));
});

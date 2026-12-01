import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { IndependentDoctorFeeCard } from './IndependentDoctorFeeCard';

vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn() } }));

let updateResult: { data: unknown; error: unknown };
let updates: Record<string, unknown>[];

beforeEach(async () => {
  await i18n.changeLanguage('en');
  updates = [];
  updateResult = { data: [{ user_id: 'doc-1' }], error: null };
  vi.mocked(supabase.from).mockImplementation((() => ({
    update: (values: Record<string, unknown>) => {
      updates.push(values);
      const chain = { eq: () => chain, select: () => Promise.resolve(updateResult) };
      return chain;
    },
  })) as never);
});

const startEditing = (fee: number | null = 250) => {
  const onSaved = vi.fn();
  render(<IndependentDoctorFeeCard userId="doc-1" fee={fee} onSaved={onSaved} />);
  fireEvent.click(screen.getByRole('button', { name: 'Change fee' }));
  return onSaved;
};

describe('IndependentDoctorFeeCard (CLN-13)', () => {
  it('saves the fee an independent doctor types', async () => {
    const onSaved = startEditing();
    fireEvent.change(screen.getByLabelText('Consultation fee (AED)'), { target: { value: '275.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save fee' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(updates).toEqual([{ consultation_fee: 275.5 }]);
    expect(screen.getByText('Fee saved.')).toBeInTheDocument();
  });

  it('saves an empty box as "not set", never AED 0', async () => {
    startEditing();
    fireEvent.change(screen.getByLabelText('Consultation fee (AED)'), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save fee' }));
    await waitFor(() => expect(updates).toEqual([{ consultation_fee: null }]));
  });

  it('refuses an invalid amount without saving', () => {
    startEditing();
    fireEvent.change(screen.getByLabelText('Consultation fee (AED)'), { target: { value: '-5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save fee' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an amount from 0 to 100000');
    expect(updates).toEqual([]);
  });

  it('explains when the database says a clinic owns the fee', async () => {
    updateResult = { data: null, error: { code: '42501', message: 'Your clinic sets your consultation fee.' } };
    const onSaved = startEditing();
    fireEvent.click(screen.getByRole('button', { name: 'Save fee' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your clinic sets your consultation fee.');
    expect(onSaved).not.toHaveBeenCalled();
  });
});

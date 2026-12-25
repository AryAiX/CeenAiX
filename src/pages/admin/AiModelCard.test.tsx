import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../lib/supabase';
import { AiModelCard } from './AiModelCard';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));

const rpc = vi.mocked(supabase.rpc);
const answer = (data: unknown, error: unknown = null) => rpc.mockResolvedValue({ data, error } as never);
const card = {
  published: true,
  model: 'test-model-1',
  processing: 'global',
  abuse_monitoring: 'standard',
  other_provider: 'none',
  confirmed_by: 'Test Manager',
  confirmed_at: '2026-12-27T21:00:00Z',
};

describe('AI model card (QA-645)', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows nothing until it is published', async () => {
    answer({ published: false });
    const { container } = render(<AiModelCard />);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_ai_model_card'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the confirmed facts, who confirmed them and the Dubai date', async () => {
    answer(card);
    render(<AiModelCard />);
    expect(await screen.findByRole('region', { name: 'AI model card' })).toBeInTheDocument();
    expect(screen.getByText('test-model-1')).toBeInTheDocument();
    expect(screen.getByText(/may process requests in other regions of the world/)).toBeInTheDocument();
    expect(screen.getByText(/up to 30 days to detect abuse/)).toBeInTheDocument();
    expect(screen.getByText('None.')).toBeInTheDocument();
    expect(screen.getByText(/Confirmed on .*28/)).toHaveTextContent(/Test Manager$/);
  });

  it('changes the text with the confirmed answers', async () => {
    answer({ ...card, processing: 'regional', abuse_monitoring: 'modified', other_provider: 'openai' });
    render(<AiModelCard />);
    expect(await screen.findByText('Stored and processed in the UAE.')).toBeInTheDocument();
    expect(screen.getByText(/doesn't keep questions and answers/)).toBeInTheDocument();
    expect(screen.getByText('OpenAI is also used.')).toBeInTheDocument();
    expect(screen.queryByText(/other regions of the world|30 days/)).not.toBeInTheDocument();
  });

  it.each([
    ['an error', null, { message: 'permission denied' }],
    ['an empty answer', null, null],
  ])('says it could not load after %s, and can try again', async (_case, data, error) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answer(data, error);
    render(<AiModelCard />);
    expect(await screen.findByRole('alert')).toHaveTextContent("The AI model card couldn't be loaded.");
    expect(screen.queryByText(/permission denied/)).not.toBeInTheDocument();
    answer(card);
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByText('test-model-1')).toBeInTheDocument();
    log.mockRestore();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    answer(card);
    render(<AiModelCard />);
    expect(await screen.findByRole('region', { name: 'بطاقة نموذج الذكاء الاصطناعي' })).toBeInTheDocument();
    expect(screen.getByText(/قد تعالج مايكروسوفت الطلبات في مناطق أخرى من العالم/)).toBeInTheDocument();
  });

  it('keeps the model name out of the app: it comes only from the confirmed row', () => {
    for (const file of ['src/pages/admin/AiModelCard.tsx', 'supabase/migrations/20261225000015_ai_model_card.sql']) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/gpt-/i);
    }
  });
});

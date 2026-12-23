import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../components/MessagesWorkspace', () => ({
  MessagesWorkspace: ({ role }: { role: string }) => <section data-testid="workspace">{`workspace for ${role}`}</section>,
}));

import i18n from '../../i18n';
import { PatientMessages } from './Messages';

/** B-M11: the patient Messages page had no test of its own (QA-581 checks only the removed badge). */
const renderMessages = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/patient/messages" element={<PatientMessages />} />
        <Route path="/patient/messages/:conversationId" element={<PatientMessages />} />
      </Routes>
    </MemoryRouter>
  );

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('Patient Messages page (B-M11)', () => {
  it('shows the title and the patient messages', () => {
    renderMessages('/patient/messages');

    const title = screen.getByRole('heading', { level: 1, name: 'Messages' });
    expect(screen.getByText('Communicate with your healthcare providers')).toBeInTheDocument();
    expect(title.parentElement).not.toHaveClass('hidden');
    expect(screen.getByTestId('workspace')).toHaveTextContent('workspace for patient');
  });

  it('hides the title on a phone while a conversation is open, so the conversation fills the screen', () => {
    renderMessages('/patient/messages/conversation-1');

    const title = screen.getByRole('heading', { level: 1, name: 'Messages' });
    expect(title.parentElement).toHaveClass('hidden', 'lg:block');
    expect(screen.getByTestId('workspace')).toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderMessages('/patient/messages');

    expect(screen.getByRole('heading', { level: 1, name: 'الرسائل' })).toBeInTheDocument();
    expect(screen.getByText('تواصل مع مقدمي الرعاية')).toBeInTheDocument();
  });
});

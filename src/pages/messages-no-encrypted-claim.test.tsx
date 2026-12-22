import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';
import ClinicMessages from './clinic/ClinicMessages';
import { DoctorMessages } from './doctor/Messages';
import { PatientMessages } from './patient/Messages';

vi.mock('../components/MessagesWorkspace', () => ({
  MessagesWorkspace: ({ role }: { role: string }) => <div data-testid="workspace">{role}</div>,
}));

// QA-581 (A-013): messages travel over a secure connection but are stored readable by the service,
// and AI chats are sent to the AI provider, so "Encrypted" / "End-to-end encrypted" / "private and
// encrypted" said more than is true. Parnia (17 Dec): remove the badges in English and Arabic.
const pages = [
  ['doctor', () => <DoctorMessages />],
  ['clinic', () => <ClinicMessages />],
  ['patient', () => <PatientMessages />],
] as const;

describe('No "Encrypted" claim on Messages (QA-581)', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it.each(pages)('%s Messages makes no encryption claim in English', async (_role, Page) => {
    await i18n.changeLanguage('en');
    render(<Page />);
    expect(screen.getByTestId('workspace')).toBeInTheDocument();
    expect(screen.queryByText(/encrypt/i)).not.toBeInTheDocument();
  });

  it.each(pages)('%s Messages makes no encryption claim in Arabic', async (_role, Page) => {
    await i18n.changeLanguage('ar');
    const { container } = render(<Page />);
    expect(container.textContent).not.toMatch(/مشف|مُشف/);
  });
});

describe('No page or component uses the old encryption badge texts (QA-581)', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return files(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });

  it('keeps the keys out of src/pages and src/components', () => {
    const root = join(process.cwd(), 'src');
    const used = [...files(join(root, 'pages')), ...files(join(root, 'components'))].filter((file) =>
      /(messages\.encrypted|encryptedBadge|aiChat\.encrypted)/.test(readFileSync(file, 'utf8'))
    );
    expect(used).toEqual([]);
  });
});

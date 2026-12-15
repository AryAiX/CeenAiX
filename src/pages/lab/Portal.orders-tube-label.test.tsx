import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { LabOrders } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

const HOSTILE_NAME = '<img src=x onerror="window.__hacked=1">Test Patient';
const HOSTILE_TEST = '<script>window.__hacked=2</script>Glucose';

let labelDoc: Document;
let labelWindow: { document: Document; focus: () => void; print: () => void };

beforeEach(() => {
  labelDoc = document.implementation.createHTMLDocument('');
  labelWindow = { document: labelDoc, focus: vi.fn(), print: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(labelWindow as unknown as Window);
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [
        labSample({
          id: 'new',
          orderCode: 'LAB-20261206-0001',
          patientName: HOSTILE_NAME,
          doctorName: 'Dr Test',
          status: 'ordered',
          specimenSummary: 'Serum (gold top)',
          tests: [labSampleTest({ testName: HOSTILE_TEST, status: 'ordered', resultValue: null })],
        }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const printLabel = (name: RegExp) => {
  render(
    <MemoryRouter>
      <LabOrders />
    </MemoryRouter>
  );
  fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name }));
};

describe('Lab orders tube label (QA-407)', () => {
  it('prints names as text, never as HTML', () => {
    printLabel(/print tube label/i);

    expect(labelDoc.querySelector('img')).toBeNull();
    expect(labelDoc.querySelector('script')).toBeNull();
    expect(labelDoc.body.textContent).toContain(HOSTILE_NAME);
    expect(labelDoc.body.textContent).toContain(HOSTILE_TEST);
    expect(labelWindow.print).toHaveBeenCalled();
  });

  it('prints the order code as text, with no fake barcode', () => {
    printLabel(/print tube label/i);

    expect(labelDoc.querySelector('h1')?.textContent).toBe('LAB-20261206-0001');
    expect(labelDoc.body.textContent).not.toMatch(/[▐▌]/);
    expect(labelDoc.body.textContent).toContain('Serum (gold top)');
  });

  it('prints the label in Arabic', async () => {
    await i18n.changeLanguage('ar');
    printLabel(/طباعة ملصق الأنبوب/);

    expect(labelDoc.documentElement.dir).toBe('rtl');
    expect(labelDoc.body.textContent).toContain('المريض');
    expect(labelDoc.title).toBe('ملصق الأنبوب · LAB-20261206-0001');
  });
});

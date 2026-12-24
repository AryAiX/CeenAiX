import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../i18n';
import { CorrectedResultNote } from './CorrectedResultNote';

/** QA-619 (Q9): the doctor and the patient see that the lab corrected a released result, and why. */
afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('CorrectedResultNote (QA-619)', () => {
  it('says the lab corrected the result, when and why', () => {
    render(<CorrectedResultNote correctedAt="2026-12-08T06:30:00.000Z" reason="Sample re-run after calibration" />);
    const note = screen.getByTestId('corrected-result');
    expect(note).toHaveTextContent('Corrected');
    expect(note).toHaveTextContent('The lab corrected this result on Dec 8, 2026 at 10:30.');
    expect(note).toHaveTextContent('Reason: Sample re-run after calibration');
  });

  it('shows nothing for a result that was never corrected', () => {
    const { container } = render(<CorrectedResultNote correctedAt={null} reason={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is in Arabic for Arabic readers', async () => {
    await i18n.changeLanguage('ar');
    render(<CorrectedResultNote correctedAt="2026-12-08T06:30:00.000Z" reason="خطأ في الإدخال" />);
    const note = screen.getByTestId('corrected-result');
    expect(note).toHaveTextContent('مُصحّحة');
    expect(note).toHaveTextContent('صحّح المختبر هذه النتيجة في');
    expect(note).toHaveTextContent('السبب: خطأ في الإدخال');
    expect(note.textContent).not.toMatch(/[A-Za-z]{3,}/);
  });
});

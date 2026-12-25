import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { code128Widths } from '../../lib/code128';
import { printTubeLabel } from './print-tube-label';
import { labSample } from './test-fixtures';

let labelDoc: Document;

beforeEach(() => {
  labelDoc = document.implementation.createHTMLDocument('');
  vi.spyOn(window, 'open').mockReturnValue({ document: labelDoc, focus: vi.fn(), print: vi.fn() } as unknown as Window);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Tube label barcode (QA-626, B-P01)', () => {
  it('prints a real Code 128 of the scan code, its digits, and a second patient identifier', () => {
    const sample = labSample({ orderCode: 'LAB-20260407-002847', patientId: 'a1b2c3d4-0000-0000-0000-000000000000', patientName: 'Test Patient One' });
    expect(printTubeLabel(sample, i18n.t.bind(i18n), 'en')).toBe(true);

    const svg = labelDoc.querySelector('[data-testid="tube-barcode"]');
    expect(svg).not.toBeNull();
    const bars = code128Widths('1202604070028470').filter((_, index) => index % 2 === 0).length;
    expect(svg?.querySelectorAll('rect')).toHaveLength(bars);
    expect(labelDoc.body.textContent).toContain('1202 6040 7002 8470');
    expect(labelDoc.body.textContent).toContain('Test Patient One');
    expect(labelDoc.body.textContent).toContain('Patient no.');
    expect(labelDoc.body.textContent).toContain('A1B2C3D4');
    // No fake bar characters.
    expect(labelDoc.body.textContent).not.toMatch(/[▐▌]/);
  });

  it('prints the order code as text only when it has no scan code', () => {
    printTubeLabel(labSample({ orderCode: 'LAB-ODD-1' }), i18n.t.bind(i18n), 'en');
    expect(labelDoc.querySelector('[data-testid="tube-barcode"]')).toBeNull();
    expect(labelDoc.body.textContent).toContain('LAB-ODD-1');
  });
});

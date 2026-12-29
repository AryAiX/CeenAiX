import { describe, expect, it } from 'vitest';
import { prescriptionPrintHtml, type PrescriptionPrintContent } from './prescription-print';
import { qrMatrix, qrSvg } from './qr-matrix';
import { prescriptionScanCode } from './scan-codes';

const ID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

const content = (overrides: Partial<PrescriptionPrintContent> = {}): PrescriptionPrintContent => ({
  language: 'en',
  brand: 'CeenAiX Health Platform',
  title: 'Prescription',
  details: [{ label: 'Patient', value: 'Test Patient' }],
  medicationsHeading: 'Prescribed medications',
  quantityLabel: 'Quantity',
  instructionsLabel: 'Instructions',
  items: [{ name: 'Amoxicillin', detail: '500 mg' }],
  disclaimer: 'Check with your doctor.',
  footerNote: 'CeenAiX',
  pageLabel: (page, total) => `Page ${page} of ${total}`,
  fileName: 'prescription',
  ...overrides,
});

describe('prescription QR code for the pharmacy (QA-626, B-P01)', () => {
  it('prints the QR code and its number when there is a scan code', () => {
    const code = prescriptionScanCode(ID) ?? '';
    const html = prescriptionPrintHtml(content({ scanCode: code, scanCodeLabel: 'Pharmacy code' }));
    expect(html).toContain('<div class="scan"><svg');
    expect(html).toContain('Pharmacy code');
    expect(html).toContain(code.slice(0, 4) + ' ' + code.slice(4, 8));
  });

  it('prints no QR code without a scan code, or when it is not digits only', () => {
    expect(prescriptionPrintHtml(content())).not.toContain('class="scan"');
    expect(prescriptionPrintHtml(content({ scanCode: '<script>1</script>', scanCodeLabel: 'Pharmacy code' }))).not.toContain(
      'class="scan"',
    );
  });

  it('builds a small QR code (version 2) for the 41-digit prescription code', () => {
    const code = prescriptionScanCode(ID) ?? '';
    expect(qrMatrix(code).size).toBe(25);
    const svg = qrSvg(code, 2);
    // 25 modules plus a 4-module quiet zone on each side, 2 px each.
    expect(svg).toContain('width="66"');
    expect(svg).not.toContain(code);
  });
});

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { formatScanCodeForReading, prescriptionScanCode } from '../../lib/scan-codes';
import { PrescriptionScanCode } from './PrescriptionScanCode';

const ID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('Patient pharmacy code (QA-626, B-P01)', () => {
  it('shows the QR code and its number on request', async () => {
    const user = userEvent.setup();
    render(<PrescriptionScanCode prescriptionId={ID} />);
    expect(screen.queryByTestId('prescription-scan-code')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show pharmacy code' }));
    const img = screen.getByRole('img', { name: 'Pharmacy QR code for this prescription' });
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(screen.getByText(formatScanCodeForReading(prescriptionScanCode(ID) ?? ''))).toBeInTheDocument();
    expect(screen.getByText(/never your name or medicines/)).toBeInTheDocument();
  });

  it('shows nothing for an id that is not a prescription id', () => {
    const { container } = render(<PrescriptionScanCode prescriptionId="RX-1" />);
    expect(container).toBeEmptyDOMElement();
  });
});

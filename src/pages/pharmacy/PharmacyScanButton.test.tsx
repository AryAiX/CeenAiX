import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { prescriptionScanCode } from '../../lib/scan-codes';
import { PharmacyScanButton } from './PharmacyScanButton';

const MINE = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
const OTHER = '9a7b1c2d-0000-4000-8000-000000000001';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Pharmacy "Scan prescription" (QA-626, B-P01)', () => {
  it('finds a scanned prescription that is in the list and closes', async () => {
    const onFound = vi.fn();
    const user = userEvent.setup();
    render(<PharmacyScanButton prescriptionIds={[MINE.toUpperCase()]} onFound={onFound} />);
    await user.click(screen.getByRole('button', { name: 'Scan prescription' }));
    await user.type(screen.getByLabelText('Scan or type the code'), `${prescriptionScanCode(MINE)}{Enter}`);
    expect(onFound).toHaveBeenCalledWith(MINE.toUpperCase());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens nothing for a prescription that is not in this pharmacy list', async () => {
    const onFound = vi.fn();
    const user = userEvent.setup();
    render(<PharmacyScanButton prescriptionIds={[MINE]} onFound={onFound} />);
    await user.click(screen.getByRole('button', { name: 'Scan prescription' }));
    await user.type(screen.getByLabelText('Scan or type the code'), `${prescriptionScanCode(OTHER)}{Enter}`);
    expect(onFound).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent("No prescription with this code is in your pharmacy's list.");
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const user = userEvent.setup();
    render(<PharmacyScanButton prescriptionIds={[MINE]} onFound={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'مسح وصفة' }));
    expect(screen.getByRole('dialog', { name: 'مسح وصفة طبية' })).toBeInTheDocument();
  });
});

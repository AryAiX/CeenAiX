import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { prescriptionScanCode, SCANNER_TEST_CODE } from '../../lib/scan-codes';
import { ScanCodeDialog } from './ScanCodeDialog';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderDialog = (onCode = vi.fn().mockReturnValue('found')) => {
  const onClose = vi.fn();
  render(<ScanCodeDialog title="Scan a sample label" expected="lab-order" onCode={onCode} onClose={onClose} />);
  return { onCode, onClose, input: screen.getByLabelText('Scan or type the code') };
};

describe('Scan box (QA-626, B-P01)', () => {
  it('is ready for a keyboard scanner: focused, and Enter looks the code up', async () => {
    const user = userEvent.setup();
    const { onCode, input } = renderDialog();
    expect(input).toHaveFocus();
    await user.type(input, '1202604070028470{Enter}');
    expect(onCode).toHaveBeenCalledWith({ ok: true, kind: 'lab-order', code: '1202604070028470' });
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
  });

  it('always checks the check digit, and never looks up a misread code', async () => {
    const user = userEvent.setup();
    const { onCode, input } = renderDialog();
    await user.type(input, '1202604070028471{Enter}');
    expect(onCode).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent("The code didn't read correctly");
  });

  it('says when the code is the other kind, or not in the list', async () => {
    const user = userEvent.setup();
    const { onCode, input } = renderDialog(vi.fn().mockReturnValue('notFound'));
    await user.type(input, `${prescriptionScanCode('3f2504e0-4f89-11d3-9a0c-0305e82c3301')}{Enter}`);
    expect(screen.getByRole('alert')).toHaveTextContent("That's a prescription code, not a sample label.");
    expect(onCode).not.toHaveBeenCalled();
    await user.type(input, '1202604070028470{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent("No sample with this code is in your lab's list.");
  });

  it('accepts digits typed on an Arabic keyboard', async () => {
    const user = userEvent.setup();
    const { onCode, input } = renderDialog();
    await user.type(input, '١٢٠٢٦٠٤٠٧٠٠٢٨٤٧٠{Enter}');
    expect(onCode).toHaveBeenCalledWith(expect.objectContaining({ code: '1202604070028470' }));
  });

  it('has a set-up panel whose test code confirms the scanner works', async () => {
    const user = userEvent.setup();
    const { onCode, input } = renderDialog();
    await user.click(screen.getByRole('button', { name: 'Set up a scanner' }));
    expect(screen.getByTestId('scanner-setup')).toHaveTextContent('keyboard (HID) mode');
    expect(screen.getByRole('img', { name: 'Test barcode' })).toBeInTheDocument();
    await user.type(input, `${SCANNER_TEST_CODE}{Enter}`);
    expect(screen.getByRole('status')).toHaveTextContent('Your scanner works');
    expect(onCode).not.toHaveBeenCalled();
  });

  it('closes with Escape', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});

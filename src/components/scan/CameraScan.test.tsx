import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { prescriptionScanCode } from '../../lib/scan-codes';

const { readCodeFromPicture } = vi.hoisted(() => ({ readCodeFromPicture: vi.fn() }));
vi.mock('../../lib/camera-scan', () => ({ readCodeFromPicture }));

import { PackScanBox } from './PackScanBox';
import { ScanCodeDialog } from './ScanCodeDialog';

const getUserMedia = vi.fn();
const stopTrack = vi.fn();
const PRESCRIPTION_ID = '11111111-2222-4333-8444-555555555555';

beforeEach(() => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
  readCodeFromPicture.mockResolvedValue(null);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(720);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), getImageData: vi.fn(() => 'picture') } as never);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  Reflect.deleteProperty(navigator, 'mediaDevices');
  await i18n.changeLanguage('en');
});

const showPackBox = () => {
  const onPack = vi.fn();
  const view = render(<PackScanBox onPack={onPack} message={null} help="Help" />);
  return { onPack, ...view };
};
const openCamera = () => userEvent.click(screen.getByRole('button', { name: 'Use the camera' }));

describe('Scan with the camera (QA-650)', () => {
  it('asks for the camera only after a tap, reads the pack, then turns the camera off', async () => {
    const { onPack } = showPackBox();
    expect(getUserMedia).not.toHaveBeenCalled();

    await openCamera();
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
    expect(await screen.findByText(/The picture stays on this device/)).toBeInTheDocument();
    await waitFor(() => expect(readCodeFromPicture).toHaveBeenCalledWith('picture', 'packs'));
    expect(onPack).not.toHaveBeenCalled();
    expect(stopTrack).not.toHaveBeenCalled();

    readCodeFromPicture.mockResolvedValue('9506000149370');
    await waitFor(() => expect(onPack).toHaveBeenCalledTimes(1));
    expect(onPack).toHaveBeenCalledWith(expect.objectContaining({ gtin: '09506000149370' }));
    expect(stopTrack).toHaveBeenCalled();
    expect(screen.queryByLabelText('Camera picture')).not.toBeInTheDocument();
  });

  it('reads our own codes in the scan dialog, with the same checks as a scanner', async () => {
    const onCode = vi.fn(() => 'found' as const);
    readCodeFromPicture.mockResolvedValue(prescriptionScanCode(PRESCRIPTION_ID));
    render(<ScanCodeDialog title="Scan a prescription" expected="prescription" onCode={onCode} onClose={vi.fn()} />);
    await openCamera();

    await waitFor(() => expect(onCode).toHaveBeenCalledWith(expect.objectContaining({ prescriptionId: PRESCRIPTION_ID })));
    expect(readCodeFromPicture).toHaveBeenCalledWith('picture', 'our-codes');
  });

  it('turns the camera off when it is closed, and when the window goes away', async () => {
    const { unmount } = showPackBox();
    await openCamera();
    await waitFor(() => expect(readCodeFromPicture).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('button', { name: 'Close the camera' }));
    expect(stopTrack).toHaveBeenCalledTimes(1);

    // Closed while the browser is still asking for permission.
    let allow: (stream: unknown) => void = () => undefined;
    getUserMedia.mockReturnValue(new Promise((resolve) => (allow = resolve)));
    await openCamera();
    unmount();
    await act(async () => allow({ getTracks: () => [{ stop: stopTrack }] }));
    await waitFor(() => expect(stopTrack).toHaveBeenCalledTimes(2));
  });

  it.each([
    ['NotAllowedError', /The browser may not use the camera/],
    ['NotFoundError', /No camera was found/],
    ['NotReadableError', /The camera couldn't be used/],
  ])('says what to do on %s; typing still works', async (name, text) => {
    getUserMedia.mockRejectedValue(new DOMException('raw browser text', name));
    const { onPack } = showPackBox();
    await openCamera();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(document.body).not.toHaveTextContent('raw browser text');
    await userEvent.type(screen.getByLabelText('Scan the medicine pack'), '9506000149370{Enter}');
    expect(onPack).toHaveBeenCalled();
  });

  it('has no camera button where the browser has no camera support', () => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    showPackBox();
    expect(screen.queryByRole('button', { name: 'Use the camera' })).not.toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    showPackBox();
    expect(screen.getByRole('button', { name: 'استخدام الكاميرا' })).toBeInTheDocument();
  });
});

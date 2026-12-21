import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';
import { supabase } from './supabase';
import { uploadAiChatAttachment } from './ai';

vi.mock('./supabase', () => ({ supabase: { storage: { from: vi.fn() } } }));

const RAW = 'new row violates row-level security policy';

describe('uploadAiChatAttachment (QA-556)', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.storage.from).mockReturnValue({
      upload: vi.fn().mockResolvedValue({ data: null, error: Object.assign(new Error(RAW), { statusCode: '403' }) }),
    } as never);
  });

  afterEach(async () => {
    consoleError.mockRestore();
    await i18n.changeLanguage('en');
  });

  const file = () => new File(['x'], 'scan.png', { type: 'image/png' });

  it('throws a plain English message, not the storage error', async () => {
    await i18n.changeLanguage('en');
    await expect(uploadAiChatAttachment('patient-1', file())).rejects.toThrow(
      'Your file could not be uploaded. Please try again.'
    );
    expect(consoleError).toHaveBeenCalledWith('[ai] attachment upload failed:', expect.objectContaining({ message: RAW }));
  });

  it('throws a plain Arabic message on the Arabic page', async () => {
    await i18n.changeLanguage('ar');
    await expect(uploadAiChatAttachment('patient-1', file())).rejects.toThrow('تعذّر رفع الملف. يرجى المحاولة مرة أخرى.');
  });
});

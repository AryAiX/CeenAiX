import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabase } from './supabase';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';
import {
  addPickedFiles,
  formatAttachmentSize,
  loadMessageAttachments,
  MESSAGE_ATTACHMENT_MAX_BYTES,
  messageAttachmentErrorKey,
  openMessageAttachmentLink,
  sendMessageWithAttachments,
  uploadMessageAttachment,
} from './message-attachments';

vi.mock('./supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn(), functions: { invoke: vi.fn() } } }));

const sized = (name: string, size: number) => {
  const file = new File(['x'], name);
  Object.defineProperty(file, 'size', { value: size });
  return file;
};

afterEach(() => {
  vi.mocked(supabase.functions.invoke).mockReset();
  vi.mocked(supabase.rpc).mockReset();
  vi.mocked(supabase.from).mockReset();
});

describe('addPickedFiles (QA-622)', () => {
  it('keeps PDF, JPG, PNG and HEIC files up to 10 MB', () => {
    const picked = ['a.pdf', 'b.JPG', 'c.jpeg', 'd.png', 'e.heic'].map((name) => sized(name, 1000));
    expect(addPickedFiles([], picked)).toEqual({ files: picked, problem: null });
  });

  it('refuses a sixth file, a file over 10 MB and other types', () => {
    const five = ['1', '2', '3', '4', '5'].map((name) => sized(`${name}.pdf`, 10));
    expect(addPickedFiles(five, [sized('6.pdf', 10)])).toEqual({ files: five, problem: 'tooMany' });
    expect(addPickedFiles([], [sized('big.pdf', MESSAGE_ATTACHMENT_MAX_BYTES + 1)])).toEqual({ files: [], problem: 'tooLarge' });
    expect(addPickedFiles([], [sized('max.pdf', MESSAGE_ATTACHMENT_MAX_BYTES)]).problem).toBeNull();
    for (const name of ['setup.exe', 'page.html', 'icon.svg', 'notes.docx', 'pdf']) {
      expect(addPickedFiles([], [sized(name, 10)])).toEqual({ files: [], problem: 'wrongType' });
    }
  });
});

describe('formatAttachmentSize', () => {
  it('shows KB or MB, with Arabic digits in Arabic', () => {
    expect(formatAttachmentSize(2_516_582, 'en')).toEqual({ value: '2.4', unit: 'mb' });
    expect(formatAttachmentSize(655_360, 'en')).toEqual({ value: '640', unit: 'kb' });
    expect(formatAttachmentSize(20, 'en')).toEqual({ value: '1', unit: 'kb' });
    expect(formatAttachmentSize(655_360, 'ar').value).toBe('٦٤٠');
  });
});

describe('server calls', () => {
  it('uploads one file with its conversation to the message-attachments function', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: { success: true, path: 'c/u/f.pdf', name: 'scan.pdf' }, error: null } as never);
    const file = new File(['%PDF-1.7'], 'scan.pdf', { type: 'application/pdf' });

    await expect(uploadMessageAttachment('conv-1', file)).resolves.toEqual({ path: 'c/u/f.pdf', name: 'scan.pdf' });

    const [name, options] = vi.mocked(supabase.functions.invoke).mock.calls[0];
    expect(name).toBe('message-attachments');
    const form = (options as { body: FormData }).body;
    expect(form.get('conversation_id')).toBe('conv-1');
    expect((form.get('file') as File).name).toBe('scan.pdf');
  });

  it('passes on the server reason when a file is refused', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: { message: 'Edge Function returned a non-2xx status code', context: { json: async () => ({ code: 'file_type', error: 'no' }) } },
    } as never);
    const error = await uploadMessageAttachment('conv-1', new File(['MZ'], 'a.pdf')).catch((err: unknown) => err);
    expect(messageAttachmentErrorKey(error)).toBe('wrongType');
  });

  it('sends the message with the stored files', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: 'msg-1', error: null } as never);
    await expect(sendMessageWithAttachments('conv-1', 'Hi', [{ path: 'p', name: 'n.pdf' }])).resolves.toBe('msg-1');
    expect(supabase.rpc).toHaveBeenCalledWith('message_send_with_attachments', {
      p_conversation_id: 'conv-1',
      p_body: 'Hi',
      p_files: [{ path: 'p', name: 'n.pdf' }],
    });
  });

  it('asks the server for a link to open a file', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: { success: true, url: 'https://x/signed' }, error: null } as never);
    await expect(openMessageAttachmentLink('att-1')).resolves.toBe('https://x/signed');
    expect(supabase.functions.invoke).toHaveBeenCalledWith('message-attachments', { body: { action: 'open', attachment_id: 'att-1' } });
  });

  it('loads the files of one conversation', async () => {
    const builder = createSupabaseQueryBuilder({ data: [{ id: 'a1' }], error: null });
    vi.mocked(supabase.from).mockReturnValue(builder as never);
    await expect(loadMessageAttachments('conv-1')).resolves.toEqual([{ id: 'a1' }]);
    expect(supabase.from).toHaveBeenCalledWith('message_attachments');
    expect(builder.eq).toHaveBeenCalledWith('conversation_id', 'conv-1');
  });
});

describe('messageAttachmentErrorKey', () => {
  it.each([
    ['file_too_large', 'tooLarge'],
    ['too_many_uploads', 'tooManyUploads'],
    ['scan_pending', 'scanPending'],
    ['scan_blocked', 'scanBlocked'],
    ['42501', 'notAllowed'],
    ['22023', 'invalid'],
    [undefined, 'generic'],
  ])('%s -> %s', (code, key) => {
    expect(messageAttachmentErrorKey({ code })).toBe(key);
  });
});

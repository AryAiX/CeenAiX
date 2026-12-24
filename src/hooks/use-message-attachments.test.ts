import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMessageAttachments } from '../lib/message-attachments';
import { useMessageAttachments } from './use-message-attachments';

vi.mock('../lib/message-attachments', () => ({ loadMessageAttachments: vi.fn() }));

const row = (id: string, message_id: string) => ({
  id,
  message_id,
  file_name: `${id}.pdf`,
  mime_type: 'application/pdf',
  size_bytes: 10,
  scan_status: 'pending',
  created_at: '2026-12-24T09:00:00Z',
});

afterEach(() => vi.mocked(loadMessageAttachments).mockReset());

describe('useMessageAttachments (QA-622)', () => {
  it('groups the conversation files by message and reloads when messages change', async () => {
    vi.mocked(loadMessageAttachments).mockResolvedValue([row('a1', 'm1'), row('a2', 'm1'), row('a3', 'm2')] as never);
    const { result, rerender } = renderHook(({ ids }) => useMessageAttachments('conv-1', ids), {
      initialProps: { ids: ['m1', 'm2'] },
    });
    await waitFor(() => expect(result.current.m1?.map((file) => file.id)).toEqual(['a1', 'a2']));
    expect(result.current.m2?.map((file) => file.id)).toEqual(['a3']);
    expect(loadMessageAttachments).toHaveBeenCalledWith('conv-1');

    rerender({ ids: ['m1', 'm2', 'm3'] });
    await waitFor(() => expect(loadMessageAttachments).toHaveBeenCalledTimes(2));
  });

  it('loads nothing without messages, and keeps the messages if files fail to load', async () => {
    const empty = renderHook(() => useMessageAttachments('conv-1', []));
    expect(empty.result.current).toEqual({});
    expect(loadMessageAttachments).not.toHaveBeenCalled();

    vi.mocked(loadMessageAttachments).mockRejectedValue(new Error('offline'));
    const failed = renderHook(() => useMessageAttachments('conv-1', ['m1']));
    await waitFor(() => expect(loadMessageAttachments).toHaveBeenCalled());
    expect(failed.result.current).toEqual({});
  });
});

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (payload: { new: Record<string, unknown> }) => void;
const channels: Array<{ name: string; filter: Record<string, unknown>; handler: Handler; subscribed: boolean }> = [];

vi.mock('../lib/supabase', () => ({
  supabase: {
    channel: vi.fn((name: string) => {
      const entry = { name, filter: {} as Record<string, unknown>, handler: (() => undefined) as Handler, subscribed: false };
      channels.push(entry);
      const channel = {
        on: (_type: string, filter: Record<string, unknown>, handler: Handler) => {
          entry.filter = filter;
          entry.handler = handler;
          return channel;
        },
        subscribe: () => {
          entry.subscribed = true;
          return channel;
        },
        entry,
      };
      return channel;
    }),
    removeChannel: vi.fn(() => Promise.resolve('ok')),
  },
}));

import { supabase } from '../lib/supabase';
import { usePharmacyLiveQueue } from './use-pharmacy-live-queue';

beforeEach(() => {
  channels.length = 0;
  vi.clearAllMocks();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('usePharmacyLiveQueue (QA-602, B-P04)', () => {
  it("listens only for new tasks of the person's pharmacy", () => {
    renderHook(() => usePharmacyLiveQueue('org-1', []));
    expect(supabase.channel).toHaveBeenCalledWith('pharmacy-queue:org-1');
    expect(channels[0].filter).toEqual({
      event: 'INSERT',
      schema: 'public',
      table: 'pharmacy_dispensing_tasks',
      filter: 'organization_id=eq.org-1',
    });
    expect(channels[0].subscribed).toBe(true);
  });

  it('counts new prescriptions (not medicines) that are not on screen yet, and drops them once the list has them', () => {
    let shown: string[] = ['rx-old'];
    const { result, rerender } = renderHook(() => usePharmacyLiveQueue('org-1', shown));
    expect(result.current.newCount).toBe(0);

    act(() => {
      channels[0].handler({ new: { id: 't1', organization_id: 'org-1', prescription_id: 'rx-1' } });
      channels[0].handler({ new: { id: 't2', organization_id: 'org-1', prescription_id: 'rx-1' } }); // 2nd medicine
      channels[0].handler({ new: { id: 't3', organization_id: 'org-1', prescription_id: null, external_ref: 'EXT-9' } });
      channels[0].handler({ new: { id: 't4', organization_id: 'org-2', prescription_id: 'rx-other' } }); // other pharmacy
      channels[0].handler({ new: { id: 't5', organization_id: 'org-1', prescription_id: 'rx-old' } }); // already shown
    });
    expect(result.current.newCount).toBe(2);

    shown = ['rx-old', 'rx-1', 'EXT-9'];
    rerender();
    expect(result.current.newCount).toBe(0);
  });

  it('does not listen without a pharmacy, and stops listening when the page closes', () => {
    const { rerender, unmount } = renderHook(({ org }: { org: string | null }) => usePharmacyLiveQueue(org, []), {
      initialProps: { org: null as string | null },
    });
    expect(supabase.channel).not.toHaveBeenCalled();
    rerender({ org: 'org-1' });
    expect(supabase.channel).toHaveBeenCalledTimes(1);
    unmount();
    expect(supabase.removeChannel).toHaveBeenCalledTimes(1);
  });
});

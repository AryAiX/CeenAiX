import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import type { PharmacyQueuePrescriptionItem } from '../../hooks';

const live = vi.hoisted(() => ({ newCount: 0, calls: [] as Array<{ org: unknown; ids: readonly string[] }> }));
vi.mock('../../hooks/use-pharmacy-live-queue', () => ({
  usePharmacyLiveQueue: (org: unknown, ids: readonly string[]) => {
    live.calls.push({ org, ids });
    return { newCount: live.newCount };
  },
}));

import { PharmacyNewPrescriptionsBanner } from './PharmacyNewPrescriptionsBanner';

const item = (id: string, prescriptionId: string) => ({ id, prescriptionId }) as unknown as PharmacyQueuePrescriptionItem;

afterEach(async () => {
  live.newCount = 0;
  live.calls.length = 0;
  await i18n.changeLanguage('en');
});

describe('PharmacyNewPrescriptionsBanner (QA-602, B-P04)', () => {
  it('shows nothing when no new prescription arrived', () => {
    render(<PharmacyNewPrescriptionsBanner organizationId="org-1" queue={[item('t1', 'rx-1')]} onRefresh={vi.fn()} />);
    expect(screen.queryByTestId('pharmacy-new-prescriptions')).toBeNull();
    // the prescriptions on screen, once each
    expect(live.calls[live.calls.length - 1]).toEqual({ org: 'org-1', ids: ['rx-1'] });
  });

  it('says how many new prescriptions arrived, and Refresh reloads the list', () => {
    live.newCount = 2;
    const onRefresh = vi.fn();
    render(<PharmacyNewPrescriptionsBanner organizationId="org-1" queue={[item('t1', 'rx-1'), item('t2', 'rx-1')]} onRefresh={onRefresh} />);
    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent('2 new prescriptions');
    expect(live.calls[live.calls.length - 1]?.ids).toEqual(['rx-1']);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('shows the banner in Arabic', async () => {
    await i18n.changeLanguage('ar');
    live.newCount = 1;
    render(<PharmacyNewPrescriptionsBanner organizationId="org-1" queue={[]} onRefresh={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('وصفة جديدة واحدة');
    expect(screen.getByRole('button', { name: 'تحديث' })).toBeInTheDocument();
  });
});

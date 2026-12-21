import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { finishSavedBooking } from './booking-after-save';

describe('finishSavedBooking (QA-543)', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  const ok = () => Promise.resolve();

  it('opens the pre-visit form when one was created', async () => {
    await expect(
      finishSavedBooking({
        notify: ok,
        findPreVisitForm: () => Promise.resolve({ data: { id: 'form-1' }, error: null }),
        prefetchVisit: ok,
      })
    ).resolves.toBe('form-1');
  });

  it('still finishes when sending the notices throws', async () => {
    await expect(
      finishSavedBooking({
        notify: () => Promise.reject(new Error('network down')),
        findPreVisitForm: () => Promise.resolve({ data: { id: 'form-1' }, error: null }),
        prefetchVisit: ok,
      })
    ).resolves.toBe('form-1');
    expect(consoleError).toHaveBeenCalled();
  });

  it('opens the visit when the pre-visit lookup returns an error', async () => {
    await expect(
      finishSavedBooking({
        notify: ok,
        findPreVisitForm: () => Promise.resolve({ data: null, error: new Error('permission denied') }),
        prefetchVisit: ok,
      })
    ).resolves.toBeNull();
  });

  it('opens the visit when a step throws before returning a promise', async () => {
    await expect(
      finishSavedBooking({
        notify: () => {
          throw new Error('sync throw');
        },
        findPreVisitForm: () => {
          throw new Error('sync throw');
        },
        prefetchVisit: () => Promise.reject(new Error('offline')),
      })
    ).resolves.toBeNull();
  });
});

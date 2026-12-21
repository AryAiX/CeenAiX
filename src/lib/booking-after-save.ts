/**
 * QA-543: once a booking or reschedule is saved, the steps that follow (notices, the pre-visit form lookup,
 * loading the visit page) must never stop the patient from reaching the visit. Before, a failure in any of them
 * left the patient on the booking page with an error although the visit was saved, so they could book it twice.
 *
 * Each step runs side by side; a failure is written to the console only. Returns the pre-visit form to open,
 * or null to open the visit itself.
 */
export interface BookingAfterSaveSteps {
  notify: () => Promise<unknown>;
  findPreVisitForm: () => Promise<{ data: { id: string } | null; error: unknown } | null>;
  prefetchVisit: () => Promise<unknown>;
}

export async function finishSavedBooking(steps: BookingAfterSaveSteps): Promise<string | null> {
  const run = <T,>(step: () => Promise<T>) => Promise.resolve().then(step);
  const [notified, preVisit, prefetched] = await Promise.allSettled([
    run(steps.notify),
    run(steps.findPreVisitForm),
    run(steps.prefetchVisit),
  ]);

  if (notified.status === 'rejected') console.error('[booking] notices failed after the visit was saved:', notified.reason);
  if (prefetched.status === 'rejected') console.error('[booking] visit prefetch failed:', prefetched.reason);

  if (preVisit.status === 'rejected') {
    console.error('[booking] pre-visit form lookup failed:', preVisit.reason);
    return null;
  }
  if (preVisit.value?.error) {
    console.error('[booking] pre-visit form lookup failed:', preVisit.value.error);
    return null;
  }
  return preVisit.value?.data?.id ?? null;
}

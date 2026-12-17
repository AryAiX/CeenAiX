import { describe, expect, it } from 'vitest';
import { appointmentIdsWithPatientVisibleNotes } from './patient-visible-notes';

describe('appointmentIdsWithPatientVisibleNotes (QA-582)', () => {
  it('keeps completed visits only: no draft from a visit in progress, no note of a cancelled visit', () => {
    expect(
      appointmentIdsWithPatientVisibleNotes([
        { id: 'a-completed', status: 'completed' },
        { id: 'a-in-progress', status: 'in_progress' },
        { id: 'a-scheduled', status: 'scheduled' },
        { id: 'a-confirmed', status: 'confirmed' },
        { id: 'a-cancelled', status: 'cancelled' },
        { id: 'a-no-show', status: 'no_show' },
        { id: 'a-unknown', status: null },
      ])
    ).toEqual(['a-completed']);
  });

  it('handles no visits', () => {
    expect(appointmentIdsWithPatientVisibleNotes(null)).toEqual([]);
    expect(appointmentIdsWithPatientVisibleNotes([])).toEqual([]);
  });
});

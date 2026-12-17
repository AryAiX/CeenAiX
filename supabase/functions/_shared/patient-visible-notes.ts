// QA-582 (A-024): a consultation note has no "finished" state and the doctor's page saves it
// while writing, so a patient (and the patient's AI assistant) may only use notes of completed
// visits. Same rule as the database rule patients_read_notes.
export type NoteVisitRow = { id: string; status: string | null };

export const appointmentIdsWithPatientVisibleNotes = (appointments: NoteVisitRow[] | null | undefined): string[] =>
  (appointments ?? []).filter((appointment) => appointment.status === 'completed').map((appointment) => appointment.id);

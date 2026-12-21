// Date helpers for the patient calendars (moved out of MonthCalendar.tsx, QA-535).

export const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
export const sameDay = (a: Date | null | undefined, b: Date | null | undefined) =>
  Boolean(a && b && startOfDay(a).getTime() === startOfDay(b).getTime());

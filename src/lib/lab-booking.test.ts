import { describe, expect, it } from 'vitest';
import {
  buildLabBookingIcs,
  escapeIcsText,
  foldIcsLine,
  formatLabWindowDay,
  formatLabWindowTime,
  groupLabWindowsByDay,
  labBookingErrorKey,
  labWindowStarts,
  parseLabBookingOptions,
} from './lab-booking';

describe('lab booking helpers (QA-625, B-M10)', () => {
  it('reads the options answer and drops malformed windows', () => {
    const options = parseLabBookingOptions({
      labAssigned: true,
      bookingEnabled: true,
      canBook: true,
      maxPatientsPerWindow: 3,
      preparationNote: 'Bring your Emirates ID.',
      fastingRequired: true,
      fastingInstructions: '  ',
      windows: [{ start: '2026-12-27T03:00:00Z', end: '2026-12-27T05:00:00Z', placesLeft: 2, mine: false }, { start: 5 }],
      booking: { id: 'b1', start: '2026-12-27T03:00:00Z', end: '2026-12-27T05:00:00Z' },
    });
    expect(options.windows).toHaveLength(1);
    expect(options.fastingInstructions).toBeNull();
    expect(options.preparationNote).toBe('Bring your Emirates ID.');
    expect(options.booking).toEqual({ id: 'b1', start: '2026-12-27T03:00:00Z', end: '2026-12-27T05:00:00Z' });
    expect(parseLabBookingOptions(null)).toMatchObject({ canBook: false, windows: [], booking: null });
  });

  it('shows the window in Dubai time, whatever the device time zone', () => {
    // 03:00 UTC is 07:00 in Dubai.
    expect(formatLabWindowTime('2026-12-27T03:00:00Z', '2026-12-27T05:00:00Z')).toBe('07:00–09:00');
    // 21:00 UTC on the 26th is already the 27th in Dubai.
    expect(formatLabWindowDay('2026-12-26T21:00:00Z', 'en')).toBe('Sunday 27 December');
    expect(formatLabWindowDay('2026-12-26T21:00:00Z', 'ar')).toContain('ديسمبر');
  });

  it('groups windows by their Dubai day in time order', () => {
    const days = groupLabWindowsByDay([
      { start: '2026-12-28T03:00:00Z', end: '2026-12-28T05:00:00Z', placesLeft: 1, mine: false },
      { start: '2026-12-27T05:00:00Z', end: '2026-12-27T07:00:00Z', placesLeft: 1, mine: false },
      { start: '2026-12-26T21:00:00Z', end: '2026-12-26T23:00:00Z', placesLeft: 1, mine: false },
    ]);
    expect(days.map((day) => day.key)).toEqual(['2026-12-27', '2026-12-28']);
    expect(days[0].windows.map((window) => window.start)).toEqual(['2026-12-26T21:00:00Z', '2026-12-27T05:00:00Z']);
  });

  it('lists the 2-hour window starts a day gives', () => {
    expect(labWindowStarts('07:00', '19:00')).toEqual(['07:00', '09:00', '11:00', '13:00', '15:00', '17:00']);
    expect(labWindowStarts('07:30', '12:00')).toEqual(['07:30', '09:30']);
    expect(labWindowStarts('07:00', '08:30')).toEqual([]);
  });

  it('maps database answers to messages', () => {
    expect(labBookingErrorKey({ code: 'P0001', hint: 'window_full', message: 'This window is full.' })).toBe('windowFull');
    expect(labBookingErrorKey({ message: 'This window is full. Please choose another time.' })).toBe('windowFull');
    expect(labBookingErrorKey({ hint: 'invalid_window' })).toBe('invalidWindow');
    expect(labBookingErrorKey({ hint: 'order_not_bookable' })).toBe('notBookable');
    expect(labBookingErrorKey({ hint: 'booking_off' })).toBe('bookingOff');
    expect(labBookingErrorKey({ hint: 'window_started' })).toBe('started');
    expect(labBookingErrorKey({ hint: 'hours' })).toBe('hours');
    expect(labBookingErrorKey({ code: '42501', message: 'nope' })).toBe('notAllowed');
    expect(labBookingErrorKey(new Error('network'))).toBe('generic');
  });

  it('escapes and folds calendar text by the calendar rules', () => {
    expect(escapeIcsText('a, b; c\\d\ne')).toBe('a\\, b\\; c\\\\d\\ne');
    const folded = foldIcsLine(`DESCRIPTION:${'ا'.repeat(80)}`);
    const lines = folded.split('\r\n');
    expect(lines.length).toBeGreaterThan(1);
    lines.forEach((line) => expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75));
    expect(lines.slice(1).every((line) => line.startsWith(' '))).toBe(true);
  });

  it('builds an invite for the booked window, not the due date', () => {
    const ics = buildLabBookingIcs(
      {
        bookingId: 'b1',
        start: '2026-12-27T03:00:00Z',
        end: '2026-12-27T05:00:00Z',
        title: 'زيارة المختبر في Gamma Lab',
        description: 'الفحوصات: CBC, HbA1c\nالصيام: 10 ساعات',
        location: 'Gamma Lab, Dubai',
      },
      new Date('2026-12-24T10:00:00Z'),
    );
    expect(ics).toContain('DTSTART:20261227T030000Z\r\n');
    expect(ics).toContain('DTEND:20261227T050000Z\r\n');
    expect(ics).toContain('UID:lab-booking-b1@ceenaix');
    expect(ics).toContain('SUMMARY:زيارة المختبر في Gamma Lab');
    expect(ics).toContain('LOCATION:Gamma Lab\\, Dubai');
    expect(ics.replace(/\r\n /g, '')).toContain('DESCRIPTION:الفحوصات: CBC\\, HbA1c\\nالصيام: 10 ساعات');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});

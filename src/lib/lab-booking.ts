import { supabase } from './supabase';
import { CLINIC_TIME_ZONE, calendarDayKeyInTimeZone } from './i18n-ui';

// QA-625 / B-M10: patients book a 2-hour lab visit window (Parnia, 24 Dec): the lab sets the most
// patients per window, and the patient sees the preparation notes (for example fasting). The
// database checks every rule; these helpers only call it and shape the answer for the screens.

export interface LabBookingWindow {
  start: string;
  end: string;
  placesLeft: number;
  mine: boolean;
}

export interface LabBookingCurrent {
  id: string;
  start: string;
  end: string;
}

export interface LabBookingOptions {
  labAssigned: boolean;
  bookingEnabled: boolean;
  canBook: boolean;
  maxPatientsPerWindow: number | null;
  preparationNote: string | null;
  fastingRequired: boolean;
  fastingInstructions: string | null;
  windows: LabBookingWindow[];
  booking: LabBookingCurrent | null;
}

const asText = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);

export const parseLabBookingOptions = (raw: unknown): LabBookingOptions => {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const windows = Array.isArray(data.windows) ? data.windows : [];
  const booking = data.booking && typeof data.booking === 'object' ? (data.booking as Record<string, unknown>) : null;
  return {
    labAssigned: data.labAssigned === true,
    bookingEnabled: data.bookingEnabled === true,
    canBook: data.canBook === true,
    maxPatientsPerWindow: typeof data.maxPatientsPerWindow === 'number' ? data.maxPatientsPerWindow : null,
    preparationNote: asText(data.preparationNote),
    fastingRequired: data.fastingRequired === true,
    fastingInstructions: asText(data.fastingInstructions),
    windows: windows
      .map((entry) => (entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}))
      .filter((entry) => typeof entry.start === 'string' && typeof entry.end === 'string')
      .map((entry) => ({
        start: entry.start as string,
        end: entry.end as string,
        placesLeft: typeof entry.placesLeft === 'number' ? entry.placesLeft : 0,
        mine: entry.mine === true,
      })),
    booking:
      booking && typeof booking.id === 'string' && typeof booking.start === 'string' && typeof booking.end === 'string'
        ? { id: booking.id, start: booking.start, end: booking.end }
        : null,
  };
};

export async function loadLabBookingOptions(orderId: string): Promise<LabBookingOptions> {
  const { data, error } = await supabase.rpc('lab_booking_options', { p_order_id: orderId });
  if (error) throw error;
  return parseLabBookingOptions(data);
}

export async function bookLabWindow(orderId: string, windowStart: string): Promise<string> {
  const { data, error } = await supabase.rpc('patient_book_lab_window', {
    p_order_id: orderId,
    p_window_start: windowStart,
  });
  if (error) throw error;
  return String(data ?? '');
}

export async function cancelLabBooking(bookingId: string): Promise<void> {
  const { error } = await supabase.rpc('patient_cancel_lab_booking', { p_booking_id: bookingId });
  if (error) throw error;
}

/** Translation key (under labBooking.errors) for a failed booking call. */
export const labBookingErrorKey = (error: unknown): string => {
  const record = (error && typeof error === 'object' ? error : {}) as { message?: unknown; hint?: unknown; code?: unknown };
  const hint = typeof record.hint === 'string' ? record.hint : '';
  const message = typeof record.message === 'string' ? record.message : '';
  if (hint === 'window_full' || /window is full/i.test(message)) return 'windowFull';
  if (hint === 'invalid_window' || /open 2-hour windows/i.test(message)) return 'invalidWindow';
  if (hint === 'order_not_bookable' || /can no longer be booked/i.test(message)) return 'notBookable';
  if (hint === 'booking_off' || /online bookings|No lab is assigned/i.test(message)) return 'bookingOff';
  if (hint === 'window_started' || /already started/i.test(message)) return 'started';
  if (hint === 'max_range' || /Patients per window/i.test(message)) return 'maxRange';
  if (hint === 'hours' || /Closing time/i.test(message)) return 'hours';
  if (hint === 'days' || /open day/i.test(message)) return 'days';
  if (hint === 'note_length' || /Preparation notes/i.test(message)) return 'noteLength';
  if (record.code === '42501') return 'notAllowed';
  return 'generic';
};

// ---------- Dubai time ----------

const dubaiParts = (value: string) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: CLINIC_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return `${get('hour')}:${get('minute')}`;
};

/** "07:00–09:00" in Dubai time, whatever the device's time zone. */
export const formatLabWindowTime = (start: string, end: string): string => `${dubaiParts(start)}–${dubaiParts(end)}`;

/** "Sunday 27 December" in the page language, in Dubai time. */
export const formatLabWindowDay = (value: string, language: string): string =>
  new Intl.DateTimeFormat(language.startsWith('ar') ? 'ar-AE' : 'en-GB', {
    timeZone: CLINIC_TIME_ZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(value));

export interface LabBookingDay {
  key: string;
  windows: LabBookingWindow[];
}

/** Windows grouped by their Dubai calendar day, in time order. */
export const groupLabWindowsByDay = (windows: readonly LabBookingWindow[]): LabBookingDay[] => {
  const days = new Map<string, LabBookingWindow[]>();
  [...windows]
    .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
    .forEach((window) => {
      const key = calendarDayKeyInTimeZone(window.start, CLINIC_TIME_ZONE);
      const list = days.get(key) ?? [];
      list.push(window);
      days.set(key, list);
    });
  return Array.from(days.entries()).map(([key, list]) => ({ key, windows: list }));
};

// ---------- Calendar invite ----------

const icsTime = (value: string) => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** RFC 5545 text: escape backslash, semicolon, comma and new lines. */
export const escapeIcsText = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** RFC 5545 lines are at most 75 octets; longer ones continue on the next line after a space. */
export const foldIcsLine = (line: string): string => {
  const encoder = new TextEncoder();
  const out: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const charSize = encoder.encode(char).length;
    const limit = out.length === 0 ? 75 : 74;
    if (size + charSize > limit) {
      out.push(current);
      current = char;
      size = charSize;
    } else {
      current += char;
      size += charSize;
    }
  }
  out.push(current);
  return out.join('\r\n ');
};

export interface LabBookingInvite {
  bookingId: string;
  start: string;
  end: string;
  title: string;
  description: string;
  location: string;
}

/** A calendar invite for the booked window: the real start and end, in the patient's language. */
export const buildLabBookingIcs = (invite: LabBookingInvite, now: Date = new Date()): string =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//CeenAiX//Lab booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:lab-booking-${invite.bookingId}@ceenaix`,
    `DTSTAMP:${icsTime(now.toISOString())}`,
    `DTSTART:${icsTime(invite.start)}`,
    `DTEND:${icsTime(invite.end)}`,
    `SUMMARY:${escapeIcsText(invite.title)}`,
    `DESCRIPTION:${escapeIcsText(invite.description)}`,
    `LOCATION:${escapeIcsText(invite.location)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .map(foldIcsLine)
    .join('\r\n') + '\r\n';

// ---------- Lab settings ----------

export interface LabBookingSettings {
  bookingEnabled: boolean;
  maxPatientsPerWindow: number;
  opensAt: string;
  closesAt: string;
  openDays: number[];
  preparationNote: string;
  updatedAt: string | null;
}

export const DEFAULT_LAB_BOOKING_SETTINGS: LabBookingSettings = {
  bookingEnabled: false,
  maxPatientsPerWindow: 4,
  opensAt: '07:00',
  closesAt: '19:00',
  openDays: [1, 2, 3, 4, 5, 6],
  preparationNote: '',
  updatedAt: null,
};

interface LabBookingSettingsRow {
  booking_enabled: boolean;
  max_patients_per_window: number;
  opens_at: string;
  closes_at: string;
  open_days: number[] | null;
  preparation_note: string | null;
  updated_at: string | null;
}

export async function loadLabBookingSettings(labId: string): Promise<LabBookingSettings> {
  const { data, error } = await supabase
    .from('lab_booking_settings')
    .select('booking_enabled, max_patients_per_window, opens_at, closes_at, open_days, preparation_note, updated_at')
    .eq('lab_id', labId)
    .maybeSingle();
  if (error) throw error;
  const row = data as LabBookingSettingsRow | null;
  if (!row) return DEFAULT_LAB_BOOKING_SETTINGS;
  return {
    bookingEnabled: row.booking_enabled,
    maxPatientsPerWindow: row.max_patients_per_window,
    opensAt: row.opens_at.slice(0, 5),
    closesAt: row.closes_at.slice(0, 5),
    openDays: row.open_days ?? [],
    preparationNote: row.preparation_note ?? '',
    updatedAt: row.updated_at,
  };
}

export async function saveLabBookingSettings(labId: string, settings: LabBookingSettings): Promise<void> {
  const { error } = await supabase.rpc('lab_set_booking_settings', {
    p_lab_id: labId,
    p_booking_enabled: settings.bookingEnabled,
    p_max_patients_per_window: settings.maxPatientsPerWindow,
    p_opens_at: settings.opensAt,
    p_closes_at: settings.closesAt,
    p_open_days: settings.openDays,
    p_preparation_note: settings.preparationNote.trim(),
  });
  if (error) throw error;
}

/** The start times of the 2-hour windows a day gives, for the settings preview ("07:00, 09:00 …"). */
export const labWindowStarts = (opensAt: string, closesAt: string): string[] => {
  const toMinutes = (value: string) => {
    const [h, m] = value.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const open = toMinutes(opensAt);
  const close = toMinutes(closesAt);
  const starts: string[] = [];
  for (let start = open; start + 120 <= close; start += 120) {
    starts.push(`${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`);
  }
  return starts;
};

export interface LabUpcomingBooking {
  id: string;
  orderId: string;
  start: string;
  end: string;
  orderCode: string | null;
  patientName: string | null;
}

interface LabBookingRow {
  id: string;
  lab_order_id: string;
  window_start: string;
  window_end: string;
}

interface LabOrderNameRow {
  id: string;
  lab_order_code: string | null;
  patient_display_name: string | null;
}

/** The lab's booked visits from now on, soonest first. */
export async function loadLabUpcomingBookings(labId: string, now: Date = new Date()): Promise<LabUpcomingBooking[]> {
  const { data, error } = await supabase
    .from('lab_bookings')
    .select('id, lab_order_id, window_start, window_end')
    .eq('lab_id', labId)
    .eq('status', 'booked')
    .gte('window_end', now.toISOString())
    .order('window_start', { ascending: true })
    .limit(200);
  if (error) throw error;
  const rows = (data ?? []) as LabBookingRow[];
  const orderIds = Array.from(new Set(rows.map((row) => row.lab_order_id)));
  const names = new Map<string, LabOrderNameRow>();
  if (orderIds.length > 0) {
    const { data: orders, error: ordersError } = await supabase
      .from('lab_orders')
      .select('id, lab_order_code, patient_display_name')
      .in('id', orderIds);
    if (ordersError) throw ordersError;
    ((orders ?? []) as LabOrderNameRow[]).forEach((order) => names.set(order.id, order));
  }
  return rows.map((row) => ({
    id: row.id,
    orderId: row.lab_order_id,
    start: row.window_start,
    end: row.window_end,
    orderCode: names.get(row.lab_order_id)?.lab_order_code ?? null,
    patientName: names.get(row.lab_order_id)?.patient_display_name ?? null,
  }));
}

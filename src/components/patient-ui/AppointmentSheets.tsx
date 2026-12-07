import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Download, MapPin } from 'lucide-react';
import { dateTimeFormatWithNumerals, resolveLocale } from '../../lib/i18n-ui';
import { saveTextFile } from '../../lib/save-file';
import { BottomSheet } from './BottomSheet';
import { ToneIcon } from './ToneIcon';
import { appointmentUi as ui } from './ui';

export interface CalendarAppointment {
  id: string;
  scheduled_at: string;
  duration_minutes: number;
  chief_complaint: string | null;
}

const toIcsDate = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function buildIcsFile(
  appointment: CalendarAppointment,
  doctorName: string,
  location: string,
  labels: { summary: string; description: string }
): string {
  const start = new Date(appointment.scheduled_at);
  const end = new Date(start.getTime() + appointment.duration_minutes * 60_000);
  const escape = (value: string) => value.replace(/[,;\\]/g, '\\$&').replace(/\n/g, '\\n');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//CeenAiX//Appointments//EN',
    'BEGIN:VEVENT',
    `UID:${appointment.id}@ceenaix`,
    `DTSTAMP:${toIcsDate(new Date())}`,
    `DTSTART:${toIcsDate(start)}`,
    `DTEND:${toIcsDate(end)}`,
    `SUMMARY:${escape(labels.summary.replace('{doctor}', doctorName))}`,
    `LOCATION:${escape(location)}`,
    `DESCRIPTION:${escape(appointment.chief_complaint ?? labels.description)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

const AppTile = ({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex min-h-[88px] flex-col items-center justify-center gap-2 rounded-[14px] border border-slate-200 bg-white p-3 text-center text-sm font-semibold text-slate-800 transition hover:border-teal-400 hover:bg-teal-50/40"
  >
    {icon}
    <span className="leading-tight">{label}</span>
  </button>
);

const SummaryRow = ({ icon, title, subtitle }: { icon: ReactNode; title: string; subtitle?: string }) => (
  <div className="flex items-center gap-3 rounded-[14px] border border-slate-200 bg-slate-50 p-3">
    {icon}
    <div className="min-w-0">
      <p className="truncate font-semibold text-slate-900">{title}</p>
      {subtitle ? <p className="text-sm text-slate-600">{subtitle}</p> : null}
    </div>
  </div>
);

/** Add an appointment to Google, Apple or Outlook calendar, or download an .ics file. */
export const AddToCalendarSheet = ({
  appointment,
  doctorName,
  location,
  onClose,
}: {
  appointment: CalendarAppointment;
  doctorName: string;
  location: string;
  onClose: () => void;
}) => {
  const { t, i18n } = useTranslation('common');
  const locale = resolveLocale(i18n.language);
  const dtOpts = (options: Intl.DateTimeFormatOptions) => dateTimeFormatWithNumerals(i18n.language, options);
  const start = new Date(appointment.scheduled_at);
  const end = new Date(start.getTime() + appointment.duration_minutes * 60_000);
  const description = appointment.chief_complaint ?? t('shared.scheduledConsultation');
  const title = `Appointment with ${doctorName}`;
  const icsLabels = {
    summary: t('patient.appointments.icsSummary', { doctor: '{doctor}' }),
    description: t('shared.scheduledConsultation'),
  };
  const downloadIcs = () => {
    // saveTextFile also works inside the phone app, where a blob: download does nothing (QA-096).
    void saveTextFile(
      buildIcsFile(appointment, doctorName, location, icsLabels),
      `appointment-${appointment.id}.ics`,
      'text/calendar'
    ).catch(() => undefined);
  };
  const googleUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${toIcsDate(start)}/${toIcsDate(end)}&details=${encodeURIComponent(description)}&location=${encodeURIComponent(location)}`;
  const outlookUrl = `https://outlook.live.com/calendar/0/deeplink/compose?subject=${encodeURIComponent(title)}&startdt=${start.toISOString()}&enddt=${end.toISOString()}&body=${encodeURIComponent(description)}&location=${encodeURIComponent(location)}`;

  return (
    <BottomSheet
      title={t('patientUi.addToCalendar', { defaultValue: 'Add to calendar' })}
      onClose={onClose}
      footer={
        <button type="button" onClick={onClose} className={`${ui.btnSecondary} w-full`}>
          {t('patientUi.close', { defaultValue: 'Close' })}
        </button>
      }
    >
      <div className="space-y-4 pb-3">
        <SummaryRow
          icon={<ToneIcon name="calendar" hue="teal" size={40} />}
          title={doctorName}
          subtitle={`${start.toLocaleDateString(locale, dtOpts({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))} · ${start.toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' }))}`}
        />
        <p className="text-sm font-semibold text-slate-900">
          {t('patientUi.chooseCalendarApp', { defaultValue: 'Choose your calendar app' })}
        </p>
        <div className="grid grid-cols-2 gap-2.5">
          <AppTile
            label="Google Calendar"
            onClick={() => window.open(googleUrl, '_blank', 'noopener,noreferrer')}
            icon={
              <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
                <path fill="#4285F4" d="M19.5 3h-3V1.5h-1.5V3h-6V1.5H7.5V3h-3C3.675 3 3 3.675 3 4.5v15c0 .825.675 1.5 1.5 1.5h15c.825 0 1.5-.675 1.5-1.5v-15c0-.825-.675-1.5-1.5-1.5zm0 16.5h-15V9h15v10.5zM7.5 6H6V4.5h1.5V6zm9 0H15V4.5h1.5V6z" />
              </svg>
            }
          />
          <AppTile
            label="Apple Calendar"
            onClick={downloadIcs}
            icon={
              <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
                <path fill="#000000" d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
              </svg>
            }
          />
          <AppTile
            label="Outlook"
            onClick={() => window.open(outlookUrl, '_blank', 'noopener,noreferrer')}
            icon={
              <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
                <path fill="#0078D4" d="M24 7.387v13.276A1.34 1.34 0 0 1 22.661 22H7.339A1.34 1.34 0 0 1 6 20.663V18h10.605a1.79 1.79 0 0 0 1.777-1.777V7.5l.72.55zm-7.612-.5H1.339A1.34 1.34 0 0 0 0 8.224v9.553A1.34 1.34 0 0 0 1.339 19.1h15.049A1.34 1.34 0 0 0 17.727 17.777V8.224A1.34 1.34 0 0 0 16.388 6.887z" />
              </svg>
            }
          />
          <AppTile
            label={t('patientUi.downloadIcs', { defaultValue: 'Download .ics file' })}
            onClick={downloadIcs}
            icon={<Download className="h-6 w-6 text-slate-600" />}
          />
        </div>
      </div>
    </BottomSheet>
  );
};

/** Open the clinic address in Google Maps, Waze or Apple Maps, or copy it. */
export const DirectionsSheet = ({
  placeName,
  address,
  onClose,
}: {
  placeName: string;
  address: string;
  onClose: () => void;
}) => {
  const { t } = useTranslation('common');
  const [copied, setCopied] = useState(false);
  const target = address || placeName;
  const encoded = encodeURIComponent(target);

  return (
    <BottomSheet
      title={t('patientUi.getDirections', { defaultValue: 'Get directions' })}
      onClose={onClose}
      footer={
        <button type="button" onClick={onClose} className={`${ui.btnSecondary} w-full`}>
          {t('patientUi.close', { defaultValue: 'Close' })}
        </button>
      }
    >
      <div className="space-y-4 pb-3">
        <SummaryRow
          icon={<ToneIcon name="pin" hue="teal" size={40} />}
          title={placeName}
          subtitle={address && address !== placeName ? address : undefined}
        />
        <p className="text-sm font-semibold text-slate-900">
          {t('patientUi.chooseMapsApp', { defaultValue: 'Choose your navigation app' })}
        </p>
        <div className="grid grid-cols-2 gap-2.5">
          <AppTile
            label="Google Maps"
            onClick={() =>
              window.open(`https://www.google.com/maps/dir/?api=1&destination=${encoded}`, '_blank', 'noopener,noreferrer')
            }
            icon={
              <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
                <path fill="#4285F4" d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
              </svg>
            }
          />
          <AppTile
            label="Waze"
            onClick={() => window.open(`https://waze.com/ul?q=${encoded}&navigate=yes`, '_blank', 'noopener,noreferrer')}
            icon={
              <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
                <path fill="#33CCFF" d="M20.54 6.63C19.08 3.24 15.79 1 12.06 1 6.56 1 2.06 5.5 2.06 11c0 2.12.67 4.08 1.8 5.69L2 22l5.5-1.73A9.94 9.94 0 0 0 12.06 21c5.5 0 9.94-4.5 9.94-10 0-1.61-.39-3.13-1.46-4.37z" />
              </svg>
            }
          />
          <AppTile
            label="Apple Maps"
            onClick={() => window.open(`https://maps.apple.com/?daddr=${encoded}&dirflg=d`, '_blank', 'noopener,noreferrer')}
            icon={
              <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
                <path fill="#000000" d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
              </svg>
            }
          />
          <AppTile
            label={
              copied
                ? t('patientUi.copied', { defaultValue: 'Copied' })
                : t('patientUi.copyAddress', { defaultValue: 'Copy address' })
            }
            onClick={() => {
              void navigator.clipboard?.writeText(target).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 2000);
              });
            }}
            icon={<Copy className="h-6 w-6 text-slate-600" />}
          />
        </div>
        <p className="flex items-center gap-1.5 text-[13px] text-slate-500">
          <MapPin className="h-3.5 w-3.5" />
          {target}
        </p>
      </div>
    </BottomSheet>
  );
};

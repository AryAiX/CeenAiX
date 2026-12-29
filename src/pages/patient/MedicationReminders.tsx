import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, BellOff, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { BOX, Note } from '../../components/patient-ui/SectionParts';
import { medicationsUi as mui, ui } from '../../components/patient-ui/ui';
import { StatusPill } from '../../components/patient-ui/ui-parts';
import type { MedicationRemindersState } from '../../hooks/use-medication-reminders';
import { reminderKey, validReminderTime, type MedicationReminder } from '../../lib/medication-reminders';
import { openPhoneNotificationSettings, usePhoneRemindersComingSoon, usePhoneRemindersState } from '../../lib/phone-reminders';

/** One dose of a medicine on an active prescription, with a time to suggest. */
export interface ReminderDose {
  itemId: string;
  doseNumber: number;
  /** "HH:MM" */
  suggestedTime: string;
  slotLabel: string;
  name: ReactNode;
  plainName: string;
  dosage: string | null;
}

const M = 'patientUi.meds.reminder';

/** Says honestly whether anything will ring here (QA-631; the page said "App ✓" while nothing did). */
const PhoneNote = ({ anyOn }: { anyOn: boolean }) => {
  const { t } = useTranslation('common');
  const phone = usePhoneRemindersState();
  if (phone === 'browser') return <Note className="mx-4 mt-3">{t(`${M}.phone.browser`)}</Note>;
  if (phone === 'old-app') {
    return (
      <Note tone="amber" className="mx-4 mt-3">
        {t(`${M}.phone.oldApp`)}
      </Note>
    );
  }
  if (phone === 'denied') {
    return (
      <Note tone="amber" className="mx-4 mt-3">
        {t(`${M}.phone.denied`)}{' '}
        <button type="button" onClick={openPhoneNotificationSettings} className="font-bold underline">
          {t(`${M}.phone.openSettings`)}
        </button>
      </Note>
    );
  }
  if (phone === 'failed') {
    return (
      <Note tone="amber" className="mx-4 mt-3">
        {t(`${M}.phone.failed`)}
      </Note>
    );
  }
  return <Note className="mx-4 mt-3">{t(anyOn && phone === 'granted' ? `${M}.phone.ready` : `${M}.phone.app`)}</Note>;
};

/**
 * QA-631 (backlog B-M07): the Reminders list. A reminder rings only after the patient turns it on; the
 * suggested times are ours, not the doctor's. Turning on, the time, pause and delete are saved.
 */
export const MedicationReminders = ({
  doses,
  state,
  clockParts,
}: {
  doses: ReminderDose[];
  state: MedicationRemindersState;
  /** "20:00" -> ["8:00", "PM"] in the page language. */
  clockParts: (value: string) => [string, string];
}) => {
  const { t } = useTranslation('common');
  const comingSoon = usePhoneRemindersComingSoon();
  const [editing, setEditing] = useState<{ key: string; time: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [deleted, setDeleted] = useState<{ key: string; reminder: MedicationReminder } | null>(null);
  const { reminders, loading, loadFailed } = state;
  const anyOn = useMemo(() => [...reminders.values()].some((reminder) => !reminder.paused), [reminders]);
  const editedTime = editing ? validReminderTime(editing.time) : null;

  const run = async (key: string, action: () => Promise<void>): Promise<boolean> => {
    setBusy(key);
    setFailed(false);
    try {
      await action();
      return true;
    } catch (error) {
      console.error('[PatientMedications] reminder not changed:', error);
      setFailed(true);
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`${BOX} mb-3 pb-1`}>
      <h2 className={`${ui.sectionTitle} px-4 pt-4`}>{t(`${M}.title`)}</h2>
      {comingSoon ? (
        <Note tone="amber" className="mx-4 mt-3">
          {t(`${M}.phone.comingSoon`)}
        </Note>
      ) : (
        <>
          <p className="px-4 pt-1 text-sm text-slate-500">{t(`${M}.intro`)}</p>
          <PhoneNote anyOn={anyOn} />
        </>
      )}
      {failed ? (
        <p role="alert" className="px-4 pt-3 text-sm font-semibold text-rose-700">
          {t(`${M}.saveFailed`)}
        </p>
      ) : null}

      {loadFailed ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 px-4 py-4 text-sm text-rose-700">
          {t(`${M}.loadFailed`)}
          <button type="button" onClick={state.reload} className={ui.link}>
            {t(`${M}.retry`)}
          </button>
        </p>
      ) : loading ? (
        <p role="status" className="px-4 py-4 text-sm text-slate-500">
          {t(`${M}.loading`)}
        </p>
      ) : (
        <ul className="mt-2.5 divide-y divide-slate-100">
          {doses.map((dose) => {
            const key = reminderKey(dose.itemId, dose.doseNumber);
            const reminder = reminders.get(key);
            const isEditing = editing?.key === key;
            const isBusy = busy === key;
            const ringing = Boolean(!comingSoon && reminder && !reminder.paused);
            const [clock, meridiem] = clockParts(reminder?.time ?? dose.suggestedTime);
            const label = `${dose.plainName} ${clock} ${meridiem}`.trim();
            const base = { itemId: dose.itemId, doseNumber: dose.doseNumber };

            return (
              <li
                key={key}
                data-testid="reminder-row"
                className="grid grid-cols-1 items-center gap-x-3.5 gap-y-1.5 px-4 py-3.5 md:grid-cols-[auto_minmax(0,1fr)_auto]"
              >
                <span className={`min-w-[84px] leading-tight ${ringing ? 'text-slate-800' : 'text-slate-400'}`}>
                  {isEditing ? (
                    <input
                      type="time"
                      value={editing.time}
                      onChange={(event) => setEditing({ key, time: event.target.value })}
                      aria-label={t(`${M}.timeLabel`, { name: dose.plainName })}
                      className={`${ui.input} !w-auto !px-2.5`}
                    />
                  ) : (
                    <>
                      <span className="text-base font-bold" dir="ltr">
                        {clock} {meridiem}
                      </span>
                      <small className="ms-2 text-[13px] font-semibold text-slate-400 md:ms-0 md:block">
                        {reminder ? dose.slotLabel : t(`${M}.suggested`)}
                      </small>
                    </>
                  )}
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <b className={`text-base font-bold ${ringing ? 'text-slate-900' : 'text-slate-500'}`}>
                    {dose.name} {dose.dosage ?? ''}
                  </b>
                  {comingSoon ? null : (
                    <StatusPill tone={ringing ? 'green' : 'grey'}>
                      {t(ringing ? `${M}.on` : reminder ? `${M}.paused` : `${M}.off`)}
                    </StatusPill>
                  )}
                </span>
                {/* QA-648: no button turns a reminder on while nothing can ring. */}
                <span className="mt-1.5 flex flex-wrap gap-1.5 empty:hidden md:mt-0">
                  {comingSoon ? null : isEditing ? (
                    <>
                      <button type="button" onClick={() => setEditing(null)} className={ui.btnSmallSecondary}>
                        {t(`${M}.cancel`)}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || !editedTime}
                        onClick={() => {
                          if (!editedTime) return;
                          // Changing the time of a paused reminder keeps it paused.
                          void run(key, () =>
                            state.save({ ...base, time: editedTime, paused: reminder?.paused ?? false })
                          ).then((saved) => {
                            if (saved) setEditing(null);
                          });
                        }}
                        className={mui.btnSmallPrimary}
                      >
                        {t(`${M}.save`)}
                      </button>
                    </>
                  ) : reminder ? (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setEditing({ key, time: reminder.time })}
                        aria-label={`${t(`${M}.edit`)}: ${label}`}
                        className={ui.btnSmallSecondary}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        {t(`${M}.edit`)}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void run(key, () => state.save({ ...reminder, paused: !reminder.paused }))}
                        aria-label={`${t(reminder.paused ? `${M}.resume` : `${M}.pause`)}: ${label}`}
                        className={ui.btnSmallSecondary}
                      >
                        {reminder.paused ? (
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {t(reminder.paused ? `${M}.resume` : `${M}.pause`)}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void run(key, () => state.remove(dose.itemId, dose.doseNumber)).then((done) => {
                            if (done) setDeleted({ key, reminder });
                          })
                        }
                        aria-label={`${t(`${M}.delete`)}: ${label}`}
                        className={ui.btnSmallSecondary}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {t(`${M}.delete`)}
                      </button>
                    </>
                  ) : (
                    <>
                      {deleted?.key === key ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void run(key, () => state.save(deleted.reminder))}
                          aria-label={`${t(`${M}.undo`)}: ${label}`}
                          className={ui.btnSmallSecondary}
                        >
                          <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                          {t(`${M}.undo`)}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setEditing({ key, time: dose.suggestedTime })}
                        aria-label={`${t(`${M}.turnOn`)}: ${label}`}
                        className={ui.btnSmallSecondary}
                      >
                        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                        {t(`${M}.turnOn`)}
                      </button>
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {comingSoon ? null : <p className="px-4 pb-3 pt-2 text-[13px] text-slate-500">{t(`${M}.privacy`)}</p>}
    </div>
  );
};

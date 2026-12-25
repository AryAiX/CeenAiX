import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';

const K = 'doctor.settings.notificationSwitches';

interface EmailNotificationSwitchProps {
  userId: string;
  /** user_profiles.notification_preferences. Email is on until the doctor switches it off. */
  preferences: Record<string, unknown> | null | undefined;
  onSaved: () => void;
}

/** QA-634: the first live choice in the doctor's notification settings. The other switches are still "Coming soon". */
export const EmailNotificationSwitch = ({ userId, preferences, onSaved }: EmailNotificationSwitchProps) => {
  const { t } = useTranslation('common');
  const [on, setOn] = useState(preferences?.email !== false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<'saved' | 'saveError' | null>(null);

  const toggle = async () => {
    const next = !on;
    setOn(next);
    setSaving(true);
    setMessage(null);
    const { data, error } = await supabase
      .from('user_profiles')
      .update({ notification_preferences: { ...preferences, email: next } })
      .eq('user_id', userId)
      .select('user_id');
    setSaving(false);
    if (error || !data || data.length === 0) {
      console.error('Could not save the email choice', error);
      // The switch goes back: it must never show a choice that was not saved.
      setOn(!next);
      setMessage('saveError');
      return;
    }
    setMessage('saved');
    onSaved();
  };

  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="min-w-0">
        <span id="notification-switch-email-title" className="font-bold text-slate-900">
          {t(`${K}.items.email.title`)}
        </span>
        <p id="notification-switch-email-body" className="mt-1 text-sm text-slate-500">
          {t(`${K}.items.email.body`)}
        </p>
        <p role="status" className={`text-sm font-semibold ${message === 'saveError' ? 'text-red-700' : 'text-emerald-700'}`}>
          {message ? t(`${K}.${message}`) : null}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="notification-switch-email-title"
        aria-describedby="notification-switch-email-body"
        disabled={saving}
        onClick={() => void toggle()}
        className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? 'bg-cyan-600' : 'bg-slate-300'}`}
      >
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition ${on ? 'start-6' : 'start-1'}`} />
      </button>
    </div>
  );
};

import { useEffect, useMemo, useRef, useState } from 'react';
import { setAppColourBlindSafe, setAppDarkMode, useAppLook } from '../../lib/app-look';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Skeleton } from '../../components/Skeleton';
import { BottomSheet } from '../../components/patient-ui/BottomSheet';
import { PathIcon, type PathIconName } from '../../components/patient-ui/PathIcon';
import { BOX, Note } from '../../components/patient-ui/SectionParts';
import { ui } from '../../components/patient-ui/ui';
import { StatusPill } from '../../components/patient-ui/ui-parts';
import { useUserProfile } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { isEmailNotificationsEnabled } from '../../lib/email-notifications';
import { isPushEnabled, usePhonePushState } from '../../lib/phone-push';
import { openPhoneNotificationSettings } from '../../lib/phone-reminders';
import { supabase } from '../../lib/supabase';
import { UaePassLinkCard } from '../../components/auth/UaePassLinkCard';

type SettingsSection = 'account' | 'privacy' | 'notifications' | 'language' | 'security' | 'support';

const SETTINGS_SECTIONS: SettingsSection[] = ['account', 'privacy', 'notifications', 'language', 'security', 'support'];

const isSettingsSection = (value: string | null): value is SettingsSection =>
  value !== null && SETTINGS_SECTIONS.some((section) => section === value);

interface Preferences {
  email: boolean;
  sms: boolean;
  push: boolean;
  shareWithDoctors: boolean;
  shareWithPharmacy: boolean;
  shareWithInsurance: boolean;
  language: string;
  largeText: boolean;
  highContrast: boolean;
}

const DEFAULT_PREFS: Preferences = {
  email: true,
  sms: true,
  push: true,
  shareWithDoctors: true,
  shareWithPharmacy: true,
  shareWithInsurance: false,
  language: 'en',
  largeText: false,
  highContrast: false,
};

function normalizePrefs(value: unknown): Preferences {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    email: typeof raw.email === 'boolean' ? raw.email : DEFAULT_PREFS.email,
    sms: typeof raw.sms === 'boolean' ? raw.sms : DEFAULT_PREFS.sms,
    push: typeof raw.push === 'boolean' ? raw.push : DEFAULT_PREFS.push,
    shareWithDoctors: typeof raw.shareWithDoctors === 'boolean' ? raw.shareWithDoctors : DEFAULT_PREFS.shareWithDoctors,
    shareWithPharmacy: typeof raw.shareWithPharmacy === 'boolean' ? raw.shareWithPharmacy : DEFAULT_PREFS.shareWithPharmacy,
    shareWithInsurance: typeof raw.shareWithInsurance === 'boolean' ? raw.shareWithInsurance : DEFAULT_PREFS.shareWithInsurance,
    language: typeof raw.language === 'string' ? raw.language : DEFAULT_PREFS.language,
    largeText: typeof raw.largeText === 'boolean' ? raw.largeText : DEFAULT_PREFS.largeText,
    highContrast: typeof raw.highContrast === 'boolean' ? raw.highContrast : DEFAULT_PREFS.highContrast,
  };
}

export const PatientSettings = () => {
  const { t, i18n } = useTranslation('common');
  const navigate = useNavigate();
  const { user, requestPasswordReset, refreshProfile } = useAuth();
  const phonePush = usePhonePushState();
  const appLook = useAppLook();
  const { data: profile, loading, error, refetch } = useUserProfile();
  const [section, setSection] = useState<SettingsSection>('account');
  // The open section is kept in the address (?section=...) so the back button, iPhone swipe-back and Android back button all return to the list.
  const [searchParams, setSearchParams] = useSearchParams();
  const sectionParam = searchParams.get('section');
  const phoneSection = isSettingsSection(sectionParam) ? sectionParam : null;
  const openedFromListRef = useRef(false);

  useEffect(() => {
    if (!phoneSection) return;
    setSection(phoneSection);
    document.querySelector('main')?.scrollTo({ top: 0 });
  }, [phoneSection]);

  const openPhoneSection = (id: SettingsSection) => {
    openedFromListRef.current = true;
    setSection(id);
    setSearchParams({ section: id });
  };

  const backToSettingsList = () => {
    if (openedFromListRef.current) {
      openedFromListRef.current = false;
      navigate(-1);
      return;
    }
    setSearchParams({}, { replace: true });
  };
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFS);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<'patient.settings.saveError' | null>(null);
  const savedTimeoutRef = useRef<number | null>(null);
  const [sendingPasswordReset, setSendingPasswordReset] = useState(false);
  const [passwordResetMessage, setPasswordResetMessage] = useState<
    { kind: 'success' | 'error'; text: string } | null
  >(null);
  const [supportModal, setSupportModal] = useState<'email' | 'bug' | 'help' | null>(null);

  useEffect(() => {
    if (error) console.error('Could not load patient settings', error);
  }, [error]);

  useEffect(() => {
    if (profile) {
      setPrefs(normalizePrefs(profile.notification_preferences));
    }
  }, [profile]);

  const sections = useMemo(
    () => [
      { id: 'account' as const, icon: 'idCard' as PathIconName, title: t('patient.settings.sectionAccount'), desc: t('patient.settings.sectionAccountDesc') },
      { id: 'privacy' as const, icon: 'eye' as PathIconName, title: t('patient.settings.sectionPrivacy'), desc: t('patient.settings.sectionPrivacyDesc') },
      { id: 'notifications' as const, icon: 'bell' as PathIconName, title: t('patient.settings.sectionNotifications'), desc: t('patient.settings.sectionNotificationsDesc') },
      { id: 'language' as const, icon: 'globe' as PathIconName, title: t('patient.settings.sectionLanguage'), desc: t('patient.settings.sectionLanguageDesc') },
      { id: 'security' as const, icon: 'lock' as PathIconName, title: t('patient.settings.sectionSecurity'), desc: t('patient.settings.sectionSecurityDesc') },
      { id: 'support' as const, icon: 'help' as PathIconName, title: t('patient.settings.sectionSupport'), desc: t('patient.settings.sectionSupportDesc') },
    ],
    [t]
  );

  const currentSection = sections.find((item) => item.id === section) ?? sections[0];

  useEffect(() => {
    return () => {
      if (savedTimeoutRef.current !== null) {
        window.clearTimeout(savedTimeoutRef.current);
      }
    };
  }, []);

  const savePreferences = async (nextPrefs = prefs) => {
    if (!user?.id) return;
    setSaving(true);
    setSaved(false);
    setSaveError(null);
    const { error: updateError } = await supabase
      .from('user_profiles')
      .update({ notification_preferences: nextPrefs })
      .eq('user_id', user.id);
    setSaving(false);
    if (updateError) {
      console.error('Could not save patient settings', updateError);
      setSaveError('patient.settings.saveError');
      // The switch goes back: it must never show a choice that was not saved.
      setPrefs(normalizePrefs(profile?.notification_preferences));
      return;
    }
    setSaved(true);
    refetch();
    // The phone asks for permission as soon as push is switched on (PhonePushSync).
    if (nextPrefs.push !== prefs.push) void refreshProfile();
    if (savedTimeoutRef.current !== null) {
      window.clearTimeout(savedTimeoutRef.current);
    }
    savedTimeoutRef.current = window.setTimeout(() => {
      setSaved(false);
      savedTimeoutRef.current = null;
    }, 2500);
  };

  const updatePref = <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    void savePreferences(next);
  };

  // Not while a saved choice is being loaded again: the page would flash and lose its place.
  if (loading && !profile) {
    return (
      <div className="mx-auto w-full max-w-6xl animate-fadeIn pb-6">
        <h1 className={ui.pageTitle}>{t('patient.settings.title')}</h1>
        <p className={ui.pageSubtitle}>{t('patient.settings.subtitle')}</p>
        {/* Parnia's review #32 (phone app): the loading shapes follow the page's layout (cards of rows), not one big block */}
        {appLook.app ? (
        <div className="mt-4 space-y-3">
          {[3, 2].map((rows, card) => (
            <div key={card} className="rounded-[20px] border border-slate-200 bg-white p-4">
              <Skeleton className="h-5 w-40" />
              <div className="mt-3 space-y-3">
                {Array.from({ length: rows }).map((_, row) => (
                  <div key={row} className="flex items-center gap-3">
                    <Skeleton className="h-9 w-9 shrink-0 rounded-[10px]" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <Skeleton className="h-4 w-1/2" />
                      <Skeleton className="h-3 w-3/4" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        ) : (
          <Skeleton className="mt-4 h-[420px] w-full rounded-[20px]" />
        )}
      </div>
    );
  }


  /** Soft ocean-blue icon tile (Settings uses the CeenAiX ocean blue, approved demo v5). */
  const tile = (name: PathIconName, className = 'h-[38px] w-[38px] rounded-xl') => (
    <span className={`cx-icon-sq grid shrink-0 place-items-center bg-[#E8F4FA] text-[#0A6A96] ${className}`}>
      <PathIcon name={name} size={18} />
    </span>
  );

  /** One settings row: title, "Coming soon" pill (or the switch, if a setting ever goes live) and its description. */
  const renderToggle = (
    key: keyof Preferences,
    label: string,
    body: string,
    options?: { comingSoon?: boolean },
  ) => (
    <div key={key} className="border-t border-[#EEF2F6] py-3.5 first:border-t-0 first:pt-0.5 last:pb-0.5">
      <div className="flex items-center justify-between gap-2.5">
        <b className={ui.rowTitle}>{label}</b>
        {options?.comingSoon ? (
          <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-slate-100 px-2.5 py-[3px] text-[13px] font-semibold text-slate-600">
            {t('patient.settings.comingSoon')}
          </span>
        ) : (
          <button
            type="button"
            // Without the saved choices, one switch would overwrite all the others.
            disabled={saving || !profile}
            onClick={() => updatePref(key, !prefs[key] as Preferences[typeof key])}
            className={`relative h-7 w-12 shrink-0 rounded-full transition ${prefs[key] ? 'bg-[#0A6A96]' : 'bg-slate-300'}`}
            aria-pressed={Boolean(prefs[key])}
            aria-label={label}
          >
            <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition ${prefs[key] ? 'start-6' : 'start-1'}`} />
          </button>
        )}
      </div>
      <p className="mt-0.5 text-sm leading-snug text-slate-500">{body}</p>
    </div>
  );

  // A live sample of the three status colours, so the switch shows at once what it changes (existing status words).
  const cbSample = (
    <div className="mt-2 flex flex-wrap gap-1.5" aria-hidden="true" data-testid="app-cb-sample">
      <StatusPill tone="green">{t('shared.appointmentStatus.confirmed')}</StatusPill>
      <StatusPill tone="amber">{t('shared.labOrderItemStatus.pending')}</StatusPill>
      <StatusPill tone="red">{t('shared.appointmentStatus.cancelled')}</StatusPill>
    </div>
  );
  const renderAppSwitch = (testId: string, on: boolean, set: (next: boolean) => void, label: string, body: string) => (
    <div key={testId} className="border-t border-[#EEF2F6] py-3.5 first:border-t-0 first:pt-0.5">
      <div className="flex items-center justify-between gap-2.5">
        <b className={ui.rowTitle}>{label}</b>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={label}
          data-testid={testId}
          onClick={() => set(!on)}
          className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? 'bg-[#0A6A96]' : 'bg-slate-300'}`}
        >
          <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition ${on ? 'start-6' : 'start-1'}`} />
        </button>
      </div>
      <p className="mt-0.5 text-sm leading-snug text-slate-500">{body}</p>
      {testId === 'app-cb-switch' ? cbSample : null}
    </div>
  );

  const box = `${BOX} mb-3 p-4`;

  const renderComingSoonNote = () => (
    <Note className="mb-3 text-sm">{t('patient.settings.comingSoonNote')}</Note>
  );

  /** Why this phone or browser gets no push, when push is switched on. */
  const renderPushNote = () => {
    if (!prefs.push || phonePush === 'granted' || phonePush === 'waiting') return null;
    if (phonePush === 'browser') return <Note className="mt-3 text-sm">{t('patient.settings.push.browser')}</Note>;
    if (phonePush === 'old-app') {
      return (
        <Note tone="amber" className="mt-3 text-sm">
          {t('patient.settings.push.oldApp')}
        </Note>
      );
    }
    if (phonePush === 'failed') {
      return (
        <Note tone="amber" className="mt-3 text-sm">
          {t('patient.settings.push.failed')}
        </Note>
      );
    }
    return (
      <Note tone="amber" className="mt-3 text-sm">
        {t('patient.settings.push.denied')}{' '}
        <button type="button" onClick={openPhoneNotificationSettings} className="font-bold underline">
          {t('patient.settings.push.openSettings')}
        </button>
      </Note>
    );
  };

  const editProfileLabel = (
    <>
      <PathIcon name="pen" size={16} />
      {t('patient.settings.editProfile')}
    </>
  );

  const renderSection = () => {
    if (section === 'account') {
      const details = [
        { label: t('patient.settings.fullName'), value: profile?.full_name },
        { label: t('patient.settings.email'), value: profile?.email },
        { label: t('patient.settings.phone'), value: profile?.phone },
        { label: t('patient.settings.city'), value: profile?.city },
      ];
      return (
        <div className={box}>
          <div className="mb-3 flex items-center justify-between gap-3 lg:mb-3">
            <h3 className="text-base font-bold text-slate-900">{t('patient.settings.accountSummary')}</h3>
            <button type="button" onClick={() => navigate('/patient/profile')} className={`${ui.btnSmallSecondary} hidden lg:inline-flex`}>
              {editProfileLabel}
            </button>
          </div>
          <dl className="m-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)_minmax(0,1.1fr)_minmax(0,0.8fr)] lg:gap-x-5 lg:gap-y-3">
            {details.map((item) => (
              <div
                key={item.label}
                className="flex items-baseline justify-between gap-3 border-t border-[#EEF2F6] py-2.5 first:border-t-0 first:pt-0.5 lg:block lg:border-t-0 lg:py-0"
              >
                <dt className="text-[13px] text-slate-500">{item.label}</dt>
                <dd
                  className={`m-0 text-end text-sm [overflow-wrap:anywhere] lg:mt-0.5 lg:text-start lg:[overflow-wrap:normal] ${
                    item.value ? 'font-semibold text-slate-900' : 'font-medium text-slate-400'
                  }`}
                >
                  {item.value ? <bdi>{item.value}</bdi> : t('patient.profile.notSet')}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex justify-end lg:hidden">
            <button type="button" onClick={() => navigate('/patient/profile')} className={ui.btnSmallSecondary}>
              {editProfileLabel}
            </button>
          </div>
        </div>
      );
    }

    if (section === 'privacy') {
      return (
        <>
          {renderComingSoonNote()}
          <div className={box}>
            {renderToggle('shareWithDoctors', t('patient.settings.shareDoctors'), t('patient.settings.shareDoctorsBody'), { comingSoon: true })}
            {renderToggle('shareWithPharmacy', t('patient.settings.sharePharmacy'), t('patient.settings.sharePharmacyBody'), { comingSoon: true })}
            {renderToggle('shareWithInsurance', t('patient.settings.shareInsurance'), t('patient.settings.shareInsuranceBody'), { comingSoon: true })}
          </div>
        </>
      );
    }

    if (section === 'notifications') {
      return (
        <>
          {isPushEnabled() || isEmailNotificationsEnabled() ? (
            <div className={box}>
              {isPushEnabled() ? (
                <>
                  {renderToggle('push', t('patient.settings.pushNotifications'), t('patient.settings.pushNotificationsBody'))}
                  {renderPushNote()}
                </>
              ) : null}
              {isEmailNotificationsEnabled()
                ? renderToggle('email', t('patient.settings.emailNotifications'), t('patient.settings.emailNotificationsBody'))
                : null}
            </div>
          ) : null}
          {renderComingSoonNote()}
          <div className={box}>
            {isEmailNotificationsEnabled()
              ? null
              : renderToggle('email', t('patient.settings.emailNotifications'), t('patient.settings.emailNotificationsBody'), { comingSoon: true })}
            {renderToggle('sms', t('patient.settings.smsNotifications'), t('patient.settings.smsNotificationsBody'), { comingSoon: true })}
            {isPushEnabled()
              ? null
              : renderToggle('push', t('patient.settings.pushNotifications'), t('patient.settings.pushNotificationsBody'), { comingSoon: true })}
          </div>
        </>
      );
    }

    if (section === 'language') {
      return (
        <div className={box}>
          <div className="flex flex-col gap-2 pb-3.5 pt-0.5 lg:flex-row lg:items-center lg:gap-3">
            <label htmlFor="patient-settings-language" className={`flex-1 ${ui.rowTitle}`}>
              {t('patient.settings.language')}
            </label>
            <span className="relative flex items-center">
              <select
                id="patient-settings-language"
                value={i18n.language.startsWith('ar') ? 'ar' : 'en'}
                onChange={(event) => {
                  updatePref('language', event.target.value);
                  void i18n.changeLanguage(event.target.value);
                }}
                className={`${ui.select} lg:w-60`}
              >
                <option value="en">English</option>
                <option value="ar">العربية</option>
              </select>
            </span>
          </div>
          {appLook.look ? (
            // App look (phone app only): working switches, remembered on this phone.
            <div className="border-t border-[#EEF2F6] pt-3.5" data-testid="app-appearance">
              <h3 className="mb-2 text-[13px] font-semibold text-slate-500">{t('patient.settings.appearance')}</h3>
              {renderAppSwitch('app-dark-switch', appLook.dark, setAppDarkMode, t('patient.settings.darkMode'), t('patient.settings.darkModeBody'))}
              {renderAppSwitch('app-cb-switch', appLook.colourBlind, setAppColourBlindSafe, t('patient.settings.colourBlindSafe'), t('patient.settings.colourBlindSafeBody'))}
            </div>
          ) : null}
          <div className="border-t border-[#EEF2F6] pt-3.5">
            {renderToggle('largeText', t('patient.settings.largeText'), t('patient.settings.largeTextBody'), { comingSoon: true })}
            {renderToggle('highContrast', t('patient.settings.highContrast'), t('patient.settings.highContrastBody'), { comingSoon: true })}
          </div>
        </div>
      );
    }

    if (section === 'security') {
      const accountEmail = (profile?.email ?? user?.email ?? '').trim();
      const handleSendReset = async () => {
        if (!accountEmail) {
          setPasswordResetMessage({
            kind: 'error',
            text: t('patient.settings.passwordResetMissingEmail', {
              defaultValue: 'Add an email to your profile before requesting a password reset.',
            }),
          });
          return;
        }
        setPasswordResetMessage(null);
        setSendingPasswordReset(true);
        const { error: resetError } = await requestPasswordReset(accountEmail);
        setSendingPasswordReset(false);
        if (resetError) {
          console.error('Could not send password reset link', resetError);
          setPasswordResetMessage({ kind: 'error', text: t('patient.settings.passwordResetError') });
          return;
        }
        setPasswordResetMessage({
          kind: 'success',
          text: t('patient.settings.passwordResetSent', {
            defaultValue: 'We just emailed a password reset link to {{email}}.',
            email: `⁦${accountEmail}⁩`,
          }),
        });
      };

      return (
        <div className={box}>
          <h3 className="mb-2.5 text-base font-bold text-slate-900">{t('patient.settings.securityTitle')}</h3>
          <p className="mb-3.5 text-sm leading-normal text-slate-600">{t('patient.settings.securityIntro')}</p>
          <button
            type="button"
            onClick={() => void handleSendReset()}
            disabled={sendingPasswordReset}
            className={`${ui.btnPrimary} w-full lg:w-auto`}
          >
            {sendingPasswordReset
              ? t('patient.settings.passwordResetSending', {
                  defaultValue: 'Sending reset link…',
                })
              : t('patient.settings.passwordResetCta', {
                  defaultValue: 'Email me a password reset link',
                })}
          </button>
          {passwordResetMessage ? (
            <p
              role="alert"
              className={`mt-2.5 text-sm ${passwordResetMessage.kind === 'error' ? 'text-[#B42318]' : 'text-[#047857]'}`}
            >
              {passwordResetMessage.text}
            </p>
          ) : null}
          <p className="mt-2.5 text-[13px] text-slate-400">{t('patient.settings.passwordManaged')}</p>
        </div>
      );
    }

    const supportRows: Array<{ id: 'email' | 'bug' | 'help'; icon: PathIconName; title: string; hint: string }> = [
      { id: 'email', icon: 'mail', title: t('patient.settings.emailSupport'), hint: 'support@ceenaix.com' },
      { id: 'bug', icon: 'bug', title: t('patient.settings.reportBug'), hint: t('patient.settings.reportBugHint') },
      { id: 'help', icon: 'book', title: t('patient.settings.helpCenter'), hint: t('patient.settings.helpCenterHint') },
    ];

    return (
      <>
        <div className={box}>
          <h3 className="mb-2.5 text-base font-bold text-slate-900">{t('patient.settings.supportTitle')}</h3>
          <p className="mb-3.5 text-sm leading-normal text-slate-600">{t('patient.settings.supportIntro')}</p>
          <div className="mt-1 overflow-hidden rounded-[14px] border border-slate-200">
            {supportRows.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => setSupportModal(row.id)}
                className="flex w-full min-w-0 items-center gap-3 border-t border-[#EEF2F6] bg-white p-3 text-start transition first:border-t-0 hover:bg-slate-50"
              >
                {tile(row.icon)}
                <span className="min-w-0 flex-1">
                  <b className={`block ${ui.rowTitle}`}>{row.title}</b>
                  <small className="block text-[13px] text-slate-500">{row.hint}</small>
                </span>
                <PathIcon name="chevronRight" size={16} className="text-slate-400 rtl:rotate-180" />
              </button>
            ))}
          </div>
        </div>

        <div className={box}>
          <h3 className="mb-2.5 text-base font-bold text-slate-900">{t('patient.settings.appInfo')}</h3>
          <dl className="m-0">
            {[
              { label: t('patient.settings.version'), value: '1.0.0' },
              { label: t('patient.settings.platform'), value: t('patient.settings.platformName') },
              { label: t('patient.settings.region'), value: t('patient.settings.regionUae') },
            ].map((item) => (
              <div key={item.label} className="flex justify-between gap-3 border-t border-slate-100 py-2.5 text-sm first:border-t-0 first:pt-0 last:pb-0">
                <dt className="text-slate-500">{item.label}</dt>
                <dd className="m-0 text-end font-semibold text-slate-900">{item.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </>
    );
  };

  const saveStatus =
    saving || saveError || saved ? (
      <p className="mb-2 text-sm">
        {saving ? <span className="text-slate-500">{t('patient.settings.saving')}</span> : null}
        {saveError ? (
          <span className="font-medium text-[#B42318]" role="alert">
            {t(saveError)}
          </span>
        ) : null}
        {saved ? <span className="font-medium text-[#047857]">{t('patient.settings.saved')}</span> : null}
      </p>
    ) : null;

  const infoList = (rows: Array<{ label: string; value: string }>) => (
    <div className="my-3 rounded-[14px] border border-[#EEF2F6] bg-slate-50 px-3.5">
      <dl className="m-0">
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between gap-3 border-t border-slate-100 py-2.5 text-sm first:border-t-0">
            <dt className="text-slate-500">{row.label}</dt>
            <dd className="m-0 text-end font-semibold text-slate-900 [overflow-wrap:anywhere]">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );

  return (
    <>
      <div className="mx-auto w-full max-w-6xl animate-fadeIn pb-6">
        <UaePassLinkCard />
        {error ? (
          <div role="alert" className="mb-3 rounded-[14px] border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
            {t('patient.settings.loadError')}
            <button type="button" onClick={() => void refetch()} className="ms-2 font-semibold underline">
              {t('shared.retry')}
            </button>
          </div>
        ) : null}

        {/* Plain title like the other redesigned pages (rezhina's pick B, 2026-12-03). */}
        <div className={`${ui.pageHeaderGap}${phoneSection ? ' hidden lg:block' : ''}`}>
          <h1 className={ui.pageTitle}>{t('patient.settings.title')}</h1>
          <p className={ui.pageSubtitle}>{t('patient.settings.subtitle')}</p>
        </div>

        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
          {phoneSection === null ? (
            <nav className="lg:hidden" aria-label={t('patient.settings.title')} data-testid="settings-phone-list">
              <ul className={`${BOX} m-0 list-none overflow-hidden p-0`}>
                {sections.map((item) => (
                  <li key={item.id} className="border-t border-[#EEF2F6] first:border-t-0">
                    <button
                      type="button"
                      onClick={() => openPhoneSection(item.id)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-start transition hover:bg-slate-50"
                    >
                      {tile(item.icon)}
                      <span className="min-w-0 flex-1">
                        <b className={`block ${ui.rowTitle}`}>{item.title}</b>
                        <small className="mt-0.5 block text-[13px] leading-snug text-slate-500">{item.desc}</small>
                      </span>
                      <PathIcon name="chevronRight" size={16} className="text-slate-400 rtl:rotate-180" />
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
          <nav className={`${BOX} hidden flex-col gap-px p-1.5 lg:flex`} aria-label={t('patient.settings.title')} data-testid="settings-desktop-nav">
            {sections.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSection(item.id)}
                  className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-start transition ${
                    active ? 'bg-[#E8F4FA]' : 'hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`cx-icon-sq grid h-8 w-8 shrink-0 place-items-center rounded-[10px] text-[#0A6A96] ${
                      active ? 'bg-white shadow-[0_1px_2px_rgba(10,53,88,0.12)]' : 'bg-[#E8F4FA]'
                    }`}
                  >
                    <PathIcon name={item.icon} size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <b className={`block text-base font-bold leading-snug ${active ? 'text-[#0A5F86]' : 'text-slate-900'}`}>{item.title}</b>
                    <small className="mt-px block text-[13px] leading-[1.35] text-slate-500">{item.desc}</small>
                  </span>
                </button>
              );
            })}
          </nav>

          <section className={phoneSection ? '' : 'hidden lg:block'} data-testid="settings-section">
            <button
              type="button"
              data-testid="settings-back"
              onClick={backToSettingsList}
              className="cx-app-hide -mt-1.5 mb-0.5 inline-flex min-h-[36px] items-center gap-0.5 pe-1.5 text-sm font-semibold text-[#0A6A96] lg:hidden"
            >
              <PathIcon name="chevronRight" size={18} className="rotate-180 rtl:rotate-0" />
              {t('patient.settings.title')}
            </button>
            <div className="mb-3.5 lg:mb-2.5 lg:mt-0.5">
              {/* Phone: the open section is the page, so its name is page-title size; desktop: section-title size. */}
              {/* App look: the open section's name moves up into the top row beside the back arrow (data-app-title). */}
              <h2
                {...(phoneSection ? { 'data-app-title': '' } : {})}
                className={`${ui.sectionTitle} max-lg:text-[22px] max-lg:leading-tight max-lg:tracking-[-0.02em]`}
              >
                {currentSection.title}
              </h2>
              <p className="mt-0.5 text-sm text-slate-500">{currentSection.desc}</p>
            </div>
            {saveStatus}
            {renderSection()}
          </section>
        </div>
      </div>

      {/* QA-104: sheets open from the page's top level (BottomSheet uses a portal), so an animated section can't trap them. */}
      {supportModal === 'email' ? (
        <BottomSheet
          title={t('patient.settings.emailSupport')}
          subtitle={t('patient.settings.emailSupportSub')}
          onClose={() => setSupportModal(null)}
          closeLabel={t('shared.close')}
          footer={
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" onClick={() => setSupportModal(null)} className={ui.btnSecondary}>
                {t('shared.cancel')}
              </button>
              <a
                href={`mailto:support@ceenaix.com?subject=Support Request — ${profile?.email ?? ''}&body=Hi CeenAiX Support,%0D%0A%0D%0AAccount: ${profile?.email ?? ''}%0D%0A%0D%0AIssue description:%0D%0A`}
                className={ui.btnPrimary}
                onClick={() => setSupportModal(null)}
              >
                {t('patient.settings.openEmail')}
              </a>
            </div>
          }
        >
          {infoList([
            { label: t('patient.settings.email'), value: 'support@ceenaix.com' },
            { label: t('patient.settings.responseTime'), value: t('patient.settings.within24h') },
            { label: t('patient.settings.hours'), value: t('patient.settings.sundayToThursday') },
          ])}
          <p className="mb-3.5 text-sm leading-normal text-slate-600">{t('patient.settings.emailSupportTip')}</p>
        </BottomSheet>
      ) : null}
      {supportModal === 'bug' ? (
        <BottomSheet
          title={t('patient.settings.reportBug')}
          subtitle={t('patient.settings.reportBugHint')}
          onClose={() => setSupportModal(null)}
          closeLabel={t('shared.close')}
          footer={
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" onClick={() => setSupportModal(null)} className={ui.btnSecondary}>
                {t('shared.cancel')}
              </button>
              <a
                href={`mailto:bugs@ceenaix.com?subject=Bug Report — CeenAiX Patient Portal&body=Account: ${profile?.email ?? ''}%0D%0A%0D%0APage where bug occurred:%0D%0A%0D%0ASteps to reproduce:%0D%0A1. %0D%0A2. %0D%0A3. %0D%0A%0D%0AExpected behavior:%0D%0A%0D%0AActual behavior:%0D%0A`}
                className={ui.btnPrimary}
                onClick={() => setSupportModal(null)}
              >
                {t('patient.settings.sendBugReport')}
              </a>
            </div>
          }
        >
          {infoList([
            { label: t('patient.settings.reportTo'), value: 'bugs@ceenaix.com' },
            { label: t('patient.settings.responseTime'), value: t('patient.settings.within48h') },
          ])}
          <p className="mb-3.5 text-sm leading-normal text-slate-600">{t('patient.settings.bugTip')}</p>
        </BottomSheet>
      ) : null}
      {supportModal === 'help' ? (
        <BottomSheet
          title={t('patient.settings.helpCenter')}
          subtitle={t('patient.settings.helpCenterHint')}
          onClose={() => setSupportModal(null)}
          closeLabel={t('shared.close')}
          footer={
            <button type="button" onClick={() => setSupportModal(null)} className={`${ui.btnSecondary} w-full`}>
              {t('shared.close')}
            </button>
          }
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="my-2.5 rounded-[14px] border border-[#EEF2F6] bg-slate-50 px-3.5 py-3">
              <b className={`block ${ui.rowTitle}`}>{t(`patient.settings.faq.q${n}`)}</b>
              <p className="mt-1 text-sm leading-normal text-slate-500">{t(`patient.settings.faq.a${n}`)}</p>
            </div>
          ))}
        </BottomSheet>
      ) : null}
    </>
  );
};

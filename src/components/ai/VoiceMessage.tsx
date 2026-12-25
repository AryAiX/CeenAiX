import { useTranslation } from 'react-i18next';
import { Loader2, Mic, X } from 'lucide-react';
import type { useVoiceMessage } from '../../hooks/use-voice-message';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { VOICE_MESSAGE_MAX_SECONDS } from '../../lib/voice-message';

type Voice = ReturnType<typeof useVoiceMessage>;

const V = 'patient.aiChat.voice';

export const VoiceMessageButton = ({ voice, disabled }: { voice: Voice; disabled: boolean }) => {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={() => void voice.start()}
      disabled={disabled || voice.status !== 'idle'}
      title={t('patient.aiChat.voiceInput')}
      aria-label={t('patient.aiChat.voiceInput')}
      data-testid="ai-voice-start"
      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white/45 transition hover:text-white/80 disabled:cursor-not-allowed disabled:opacity-60 ailt:text-slate-500 ailt:hover:text-slate-900"
    >
      <Mic className="h-[18px] w-[18px]" aria-hidden />
    </button>
  );
};

/** Shown above the message box while recording. It says where the voice goes before anything is sent. */
export const VoiceMessagePanel = ({ voice }: { voice: Voice }) => {
  const { t, i18n } = useTranslation();
  if (voice.status === 'idle') {
    return voice.problem ? (
      <p role="alert" className="mb-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px] text-amber-100 ailt:text-amber-900">
        {t(`${V}.${voice.problem}`)}
      </p>
    ) : null;
  }
  const recording = voice.status === 'recording';
  return (
    <div
      data-testid="ai-voice-panel"
      className="mb-2 rounded-xl border border-cyan-400/30 bg-cyan-400/10 px-3 py-2.5 text-white ailt:border-cyan-200 ailt:bg-cyan-50 ailt:text-slate-900"
    >
      <div className="flex flex-wrap items-center gap-2">
        {recording ? (
          <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" aria-hidden />
        ) : (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
        )}
        <p role="status" className="text-sm font-semibold">
          {t(`${V}.${voice.status}`)}
        </p>
        {recording ? (
          <span className="text-sm tabular-nums opacity-80" data-testid="ai-voice-time">
            {t(`${V}.time`, {
              seconds: formatLocaleDigits(voice.seconds, i18n.language),
              max: formatLocaleDigits(VOICE_MESSAGE_MAX_SECONDS, i18n.language),
            })}
          </span>
        ) : null}
        <span className="ms-auto flex gap-2">
          <button
            type="button"
            onClick={voice.cancel}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-3 text-sm font-semibold hover:bg-slate-400/15"
          >
            <X className="h-4 w-4" aria-hidden />
            {t('shared.cancel')}
          </button>
          {recording ? (
            <button
              type="button"
              onClick={voice.finish}
              className="min-h-[40px] rounded-xl bg-[#0D9488] px-4 text-sm font-semibold text-white hover:bg-[#0F766E]"
            >
              {t(`${V}.done`)}
            </button>
          ) : null}
        </span>
      </div>
      <p className="mt-1 text-[13px] leading-snug opacity-80">{t(`${V}.privacy`)}</p>
    </div>
  );
};

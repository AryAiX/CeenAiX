import { useCallback, useEffect, useRef, useState } from 'react';
import { VOICE_MESSAGE_MAX_SECONDS, voiceMessageToText } from '../lib/voice-message';

export type VoiceMessageStatus = 'idle' | 'asking' | 'recording' | 'writing';
export type VoiceMessageProblem = 'blocked' | 'noMicrophone' | 'noWords' | 'failed';

const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

export const canRecordVoice = (): boolean =>
  typeof navigator !== 'undefined' &&
  typeof navigator.mediaDevices?.getUserMedia === 'function' &&
  typeof MediaRecorder !== 'undefined' &&
  typeof OfflineAudioContext !== 'undefined';

const problemOf = (error: unknown): VoiceMessageProblem => {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'blocked';
  if (name === 'NotFoundError' || name === 'NotReadableError') return 'noMicrophone';
  return 'failed';
};

/**
 * QA-644 (Q7, B-M05): one voice message for the AI chat. The microphone is asked for only when the
 * patient taps the button, and is let go as soon as they stop. `cancel` sends nothing. The recording
 * stays in memory until it is turned into text, then it is gone.
 */
export function useVoiceMessage(onText: (text: string) => void) {
  const [status, setStatus] = useState<VoiceMessageStatus>('idle');
  const [seconds, setSeconds] = useState(0);
  const [problem, setProblem] = useState<VoiceMessageProblem | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  /** Goes up on every start and cancel, so an answer that comes too late is dropped. */
  const attempt = useRef(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const letGo = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    const current = recorder.current;
    recorder.current = null;
    current?.stream.getTracks().forEach((track) => track.stop());
    return current;
  }, []);

  const cancel = useCallback(() => {
    attempt.current += 1;
    const current = letGo();
    if (current && current.state !== 'inactive') current.stop();
    setStatus('idle');
  }, [letGo]);

  const finish = useCallback(() => {
    const current = recorder.current;
    if (current && current.state !== 'inactive') current.stop();
  }, []);

  const start = useCallback(async () => {
    const mine = ++attempt.current;
    setProblem(null);
    setSeconds(0);
    setStatus('asking');
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (mine !== attempt.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const mimeType = RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
      const current = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const parts: Blob[] = [];
      current.ondataavailable = (event) => {
        if (event.data.size > 0) parts.push(event.data);
      };
      current.onstop = async () => {
        if (mine !== attempt.current) return;
        letGo();
        setStatus('writing');
        try {
          const text = await voiceMessageToText(new Blob(parts, { type: current.mimeType || mimeType || 'audio/webm' }));
          if (mine !== attempt.current) return;
          if (text) onTextRef.current(text);
          else setProblem('noWords');
        } catch (error) {
          if (mine !== attempt.current) return;
          console.error('[voice] turning the recording into text failed:', error);
          setProblem('failed');
        }
        setStatus('idle');
      };
      recorder.current = current;
      current.start();
      setStatus('recording');
      const startedAt = Date.now();
      timer.current = setInterval(() => {
        const passed = Math.floor((Date.now() - startedAt) / 1000);
        setSeconds(Math.min(passed, VOICE_MESSAGE_MAX_SECONDS));
        if (passed >= VOICE_MESSAGE_MAX_SECONDS) finish();
      }, 250);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (mine !== attempt.current) return;
      letGo();
      setProblem(problemOf(error));
      setStatus('idle');
    }
  }, [finish, letGo]);

  // Leaving the page, or putting the app in the background, never keeps the microphone on.
  useEffect(() => {
    const onHide = () => {
      if (document.hidden && recorder.current) cancel();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      attempt.current += 1;
      const current = letGo();
      if (current && current.state !== 'inactive') current.stop();
    };
  }, [cancel, letGo]);

  return { status, seconds, problem, start, finish, cancel };
}

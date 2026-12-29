import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera } from 'lucide-react';
import type { CameraCodes } from '../../lib/camera-scan';

// QA-650 / B-P01 part 2: the camera for whoever has no scanner (Parnia, 24 Dec: fallbacks are the camera,
// then typing). The browser asks for the camera only after a tap. Pictures are read on this device and
// are never saved or sent.

const LOOK_EVERY_MS = 200;
/** Enough detail for a small pack code, without slowing an old phone down. */
const PICTURE_WIDTH = 1280;

type CameraProblem = 'blocked' | 'none' | 'failed';

const problemOf = (error: unknown): CameraProblem => {
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'blocked';
  return name === 'NotFoundError' || name === 'OverconstrainedError' ? 'none' : 'failed';
};

const CameraView = ({
  codes,
  onText,
  onProblem,
}: {
  codes: CameraCodes;
  onText: (text: string) => void;
  onProblem: (problem: CameraProblem) => void;
}) => {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const callbacks = useRef({ onText, onProblem });
  useEffect(() => {
    callbacks.current = { onText, onProblem };
  }, [onText, onProblem]);

  useEffect(() => {
    let active = true;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      active = false;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };

    const run = async () => {
      const [camera, reader] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: PICTURE_WIDTH } },
        }),
        // Kept as a value: when it can't load, the camera that was opened must still be turned off.
        import('../../lib/camera-scan').catch(() => null),
      ]);
      stream = camera;
      const video = videoRef.current;
      if (!active || !reader || !video) {
        const wanted = active;
        stop();
        if (wanted) callbacks.current.onProblem('failed');
        return;
      }
      video.srcObject = camera;
      await video.play();
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('No canvas');

      const look = async () => {
        if (!active) return;
        if (video.videoWidth > 0) {
          const scale = Math.min(1, PICTURE_WIDTH / video.videoWidth);
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const text = await reader.readCodeFromPicture(context.getImageData(0, 0, canvas.width, canvas.height), codes);
          if (!active) return;
          if (text) {
            stop();
            callbacks.current.onText(text);
            return;
          }
        }
        timer = setTimeout(() => void look().catch(fail), LOOK_EVERY_MS);
      };
      await look();
    };

    const fail = (error: unknown) => {
      if (!active) return;
      console.warn('[scan] camera failed:', error);
      stop();
      callbacks.current.onProblem(problemOf(error));
    };
    run().catch(fail);
    return stop;
  }, [codes]);

  return (
    <div className="mt-2 overflow-hidden rounded-lg bg-slate-900">
      <video ref={videoRef} muted playsInline aria-label={t('cameraScan.view')} className="max-h-64 w-full object-contain" />
      <p role="status" className="px-3 py-2 text-xs text-white">
        {t('cameraScan.hint')}
      </p>
    </div>
  );
};

export const CameraScan = ({ codes, onText, disabled }: { codes: CameraCodes; onText: (text: string) => void; disabled?: boolean }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  // An old browser, or a page that isn't https: scanning and typing still work.
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null;

  return (
    <div className="mt-2">
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setProblem(null);
          setOpen((current) => !current);
        }}
        className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
      >
        <Camera className="h-4 w-4" aria-hidden="true" />
        {t(open ? 'cameraScan.close' : 'cameraScan.open')}
      </button>
      {open && !disabled ? (
        <CameraView
          codes={codes}
          onText={(text) => {
            setOpen(false);
            onText(text);
          }}
          onProblem={(next) => {
            setOpen(false);
            setProblem(next);
          }}
        />
      ) : null}
      {problem ? (
        <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {t(`cameraScan.problems.${problem}`)}
        </p>
      ) : null}
    </div>
  );
};

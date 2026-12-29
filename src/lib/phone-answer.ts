import { useEffect, useState } from 'react';
import { isInsideMobileApp } from './save-file';

/**
 * Where the person is: a browser, an app version that can't do this yet, or the app, with the phone's
 * answer ('waiting' until it comes).
 */
export type PhoneState = 'browser' | 'old-app' | 'waiting' | 'granted' | 'denied' | 'undetermined' | 'failed';

const ANSWERS = ['granted', 'denied', 'undetermined', 'failed'] as const;
type PhoneAnswer = (typeof ANSWERS)[number];

declare global {
  interface Window {
    /** Set by the phone app before the page loads. Older versions don't have the later flags. */
    CeenAiXApp?: { platform?: string; medicineReminders?: boolean; push?: boolean };
  }
}

/**
 * A hook with the phone's latest answer to one kind of request. The app answers with an event that
 * carries `permission`; the answer is kept, so a page opened later knows it too.
 */
export function createPhoneState(statusEvent: string, supported: () => boolean): () => PhoneState {
  let lastAnswer: PhoneAnswer | null = null;
  if (typeof window !== 'undefined') {
    window.addEventListener(statusEvent, (event) => {
      const permission = (event as CustomEvent<{ permission?: string } | null>).detail?.permission;
      lastAnswer = ANSWERS.find((answer) => answer === permission) ?? 'failed';
    });
  }

  const currentState = (): PhoneState => {
    if (!isInsideMobileApp()) return 'browser';
    if (!supported()) return 'old-app';
    return lastAnswer ?? 'waiting';
  };

  return function usePhoneState() {
    const [state, setState] = useState(currentState);
    useEffect(() => {
      const update = () => setState(currentState());
      update();
      window.addEventListener(statusEvent, update);
      return () => window.removeEventListener(statusEvent, update);
    }, []);
    return state;
  };
}

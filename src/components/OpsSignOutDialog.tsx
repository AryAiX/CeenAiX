import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../lib/auth-context';

/**
 * QA-310: the "Sign out" question of the pharmacy, admin and lab frame. It was English only
 * ("Sign Out", "Are you sure…", "Cancel", "Yes, Sign Out"), not announced as a dialog, did not
 * close with Escape, and failed without a word. Starts on "Cancel" (like the clinic one, QA-248).
 */
export const OpsSignOutDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const { t, i18n } = useTranslation('common');
  const navigate = useNavigate();
  const { signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    setFailed(false);
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  const handleSignOut = async () => {
    setSigningOut(true);
    setFailed(false);
    const { error } = await signOut();
    setSigningOut(false);
    if (!error) {
      onClose();
      navigate('/auth/login', { replace: true });
    } else {
      setFailed(true);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="ops-signout-title"
        aria-describedby="ops-signout-body"
        dir={i18n.dir()}
        className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl"
      >
        <h3 id="ops-signout-title" className="text-lg font-bold text-gray-900">
          {t('opsShell.signOutTitle', { defaultValue: 'Sign out' })}
        </h3>
        <p id="ops-signout-body" className="mt-2 text-sm text-gray-500">
          {t('opsShell.signOutQuestion', { defaultValue: 'Are you sure you want to sign out?' })}
        </p>
        {failed ? (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {t('opsShell.signOutFailed', { defaultValue: 'Could not sign out. Please try again.' })}
          </p>
        ) : null}
        <div className="mt-6 flex items-center gap-3">
          <button
            ref={cancelRef}
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
          >
            {t('opsShell.cancel', { defaultValue: 'Cancel' })}
          </button>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
            className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-60"
          >
            {signingOut
              ? t('opsShell.signingOut', { defaultValue: 'Signing out…' })
              : t('opsShell.signOutConfirm', { defaultValue: 'Yes, sign out' })}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

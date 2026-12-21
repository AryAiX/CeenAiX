/**
 * In the phone app the page runs under the iPhone home bar, and bars at the bottom keep that space free
 * (--safe-bottom in index.css). While the keyboard is open the home bar is hidden behind it, so that space
 * would show as an empty gap above the keyboard. This marks the page while the keyboard is open so the
 * space drops to 0. In a normal browser --safe-bottom is already 0, so this changes nothing there.
 */
const KEYBOARD_MIN_HEIGHT = 150;

export function startKeyboardSafeAreaSync(): () => void {
  const viewport = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!viewport) return () => undefined;
  const update = () => {
    const open = window.innerHeight - viewport.height > KEYBOARD_MIN_HEIGHT;
    document.documentElement.classList.toggle('keyboard-open', open);
  };
  viewport.addEventListener('resize', update);
  update();
  return () => viewport.removeEventListener('resize', update);
}

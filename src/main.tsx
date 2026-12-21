import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { startAppStatusBarSync } from './lib/app-status-bar';
import { startKeyboardSafeAreaSync } from './lib/safe-area';
import { startAppLook } from './lib/app-look';
import './i18n';
import './index.css';

// Inside the phone app, keep the strip behind the clock dimmed while a sheet or the menu is open (QA-102).
startAppStatusBarSync();
// Inside the phone app, bars at the bottom stop leaving room for the home bar while the keyboard is open.
startKeyboardSafeAreaSync();
startAppLook();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

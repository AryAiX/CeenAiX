# CeenAiX App — Overview

The app in `mobile/` is a thin native shell (Expo, React Native) around the web
portal. It opens `EXPO_PUBLIC_WEB_URL` (production: `https://www.ceenaix.com`)
in a full-screen `react-native-webview`, starting at `/auth/login?role=patient`.
The login page sends a signed-in patient straight to their portal.

There are no native copies of web screens. Any change to `src/pages/*` ships to
the app as soon as the website is deployed, with no app update.

## What the shell adds

| Feature | Behaviour |
|---|---|
| Splash screen | Native splash stays up until the first page finishes loading (10 s cap). |
| Offline screen | A failed page load shows a native "You are offline" card with **Try again**. |
| Face ID / fingerprint re-lock | After 5 minutes in the background, a signed-in user (any path outside `/` and `/auth/*`) must unlock with biometrics. Skipped when the device has no enrolled biometrics. |
| Privacy cover | The app switcher shows a blank screen instead of health data. |
| Video visits | Camera and microphone are granted to the portal origin for LiveKit consultations (`mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"`). |
| Uploads | `<input type="file">` uses the native camera, photo library and file picker. |
| External links | Other sites open in an in-app browser sheet. Maps, Waze, WhatsApp, `tel:`, `mailto:` and similar links open the native app. |
| Deep links | `ceenaix://<path>` opens `<web url>/<path>`, e.g. `ceenaix://patient/appointments`. |
| Navigation | iOS swipe-back and the Android back button move back through web history. |
| Medicine reminders | The portal posts the times of day the patient turned on (`src/lib/phone-reminders.ts`). The app rings at those times every day with a daily local notification, also without internet. See below. |
| Push notifications | The app asks the phone for permission after a patient signs in and gives the portal the phone's Apple or Google address. See below. |
| Language | Native screens (offline, lock) follow the device language (English / Arabic). The portal keeps its own language switch. |

The web view user agent ends with `CeenAiXApp/1.0`, and `window.CeenAiXApp`
(`{ platform, medicineReminders, push }`) is defined before the page loads, so the web app can detect the
shell if it ever needs to.

## Medicine reminders

- A reminder is a row in `medication_reminders` (one per dose), written only when the patient turns it on.
- The portal sends the app the full list of times when it opens, comes back to the front, or a reminder
  changes. The app replaces its daily notifications with that list (`mobile/src/medicine-reminders.ts`).
- The text is always "Time for your medicine. Open CeenAiX to see which one." No medicine, doctor or
  clinic name is sent to the app or shown on the lock screen. A tap opens today's doses.
- Signing out turns the phone's reminders off. A session that merely ends leaves them on.
- A change made on another device, or a prescription the doctor ends, reaches the phone the next time
  the app is opened.
- They are local notifications, so no Apple or Google push key is needed.
- Android may deliver a reminder some minutes late, because the app doesn't ask for the exact alarm
  permission.
- The page says reminders are "coming soon", with nothing to turn on, until the app version that rings is in
  the App Store and Google Play. Then set `VITE_PHONE_REMINDERS_ENABLED=true` for the web build and deploy it
  again. A test build of the app can ring before that, without the setting.
- After that, app versions without `window.CeenAiXApp.medicineReminders` show "Update the CeenAiX app".

## Push notifications

- After a patient signs in, the portal asks the app to turn push on (`src/lib/phone-push.ts`,
  `mobile/src/push.ts`). The portal saves the phone's address with `register_push_device`.
- The text is always "You have a new update. Open the app to see it." in English or Arabic. A tap opens
  the Notifications page.
- Signing out removes the address and tells Apple or Google to stop. So does someone who is not a
  patient signing in on the same phone.
- Settings › Notifications turns push off for all of the patient's phones.
- Keys, sending and problems: `docs/runbooks/push-notifications.md`.

## Preview PIN

`www.ceenaix.com` and `dev.ceenaix.com` show the pre-launch preview PIN
(`src/lib/preview-access.ts`). The shell marks preview access as granted before
each page loads, so app users and App Store reviewers go straight to sign-in.
The PIN is a client-side gate only; it never protected data.

## Not in the shell yet

- **File downloads triggered by `<a download>` or blob URLs.** Signed document links open in the in-app browser instead.

## Security

- The shell holds no keys. Supabase auth, RLS and Edge Functions are exactly the web app's.
- The session lives in the web view's storage (WKWebView / Android WebView), like a browser.
- Only the portal origin can use the camera and microphone without a prompt; other origins never load at top level inside the web view.

/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set to "true" to let people attach files to messages (QA-622), once a virus scanner is connected. */
  readonly VITE_MESSAGE_ATTACHMENTS_ENABLED?: string;
  /** Set to "false" to disable the preview PIN screen (e.g. at public launch). */
  readonly VITE_PREVIEW_PIN_GATE?: string;
  /** Set to "true" to show UAE Pass sign-in and linking (CLN-02), once its credentials are set. */
  readonly VITE_UAE_PASS_ENABLED?: string;
  /** Set to "true" to offer push notifications (QA-632), once the Apple and Google keys are set. */
  readonly VITE_PUSH_NOTIFICATIONS_ENABLED?: string;
  /** Set to "true" to offer medicine reminders (QA-648), once the app version that rings is in the stores. */
  readonly VITE_PHONE_REMINDERS_ENABLED?: string;
  /** Set to "true" to offer the email switches (QA-634), once the email sender is turned on. */
  readonly VITE_EMAIL_NOTIFICATIONS_ENABLED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

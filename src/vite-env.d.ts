/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set to "false" to disable the preview PIN screen (e.g. at public launch). */
  readonly VITE_PREVIEW_PIN_GATE?: string;
  /** Set to "true" to show UAE Pass sign-in and linking (CLN-02), once its credentials are set. */
  readonly VITE_UAE_PASS_ENABLED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

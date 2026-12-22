import {
  FunctionsFetchError,
  FunctionsHttpError,
  FunctionsRelayError,
} from '@supabase/supabase-js';
import i18n from 'i18next';
import { AiContentFilteredError, readContentFilteredBody } from './ai-content-filter';
import { convertAudioBlobToWav } from './audio-wav';
import { supabase } from './supabase';
import type {
  AiClinicalNote,
  AudioInputChannel,
  ChannelAudioPaths,
  ClinicalNoteDiagnosis,
  ClinicalNoteFollowUp,
  ClinicalNoteMedication,
  ClinicalNoteOutputLanguage,
  ClinicalNotePromptTemplate,
  ConsultationScribeInputMode,
  ConsultationTranscript,
  LiveCue,
  LiveCueKind,
  SpeakerChannelRole,
  SpeakerReferenceAudioPaths,
  SmartSuggestion,
  SpeakerChannelMap,
  TranscriptSegment,
  TranscriptSpeaker,
} from '../types';

export const CONSULTATION_AUDIO_BUCKET = 'consultation-audio';
export const SPEAKER_CHANNEL_MAP_STORAGE_KEY = 'ceenaix.consultationScribe.speakerChannelMap';

export type SpeakerChannelPreference = 'left-doctor' | 'left-patient';

const VALID_SPEAKERS: ReadonlySet<TranscriptSpeaker> = new Set(['doctor', 'patient', 'unknown']);

export const DEFAULT_SPEAKER_CHANNEL_MAP: SpeakerChannelMap = {
  left: 'doctor',
  right: 'patient',
};

export const REVERSED_SPEAKER_CHANNEL_MAP: SpeakerChannelMap = {
  left: 'patient',
  right: 'doctor',
};

export function preferenceToSpeakerChannelMap(preference: SpeakerChannelPreference): SpeakerChannelMap {
  return preference === 'left-patient' ? REVERSED_SPEAKER_CHANNEL_MAP : DEFAULT_SPEAKER_CHANNEL_MAP;
}

export function speakerChannelMapToPreference(map: SpeakerChannelMap): SpeakerChannelPreference {
  return map.left === 'patient' ? 'left-patient' : 'left-doctor';
}

export function normalizeSpeakerChannelMap(value: unknown): SpeakerChannelMap {
  if (!value || typeof value !== 'object') {
    return DEFAULT_SPEAKER_CHANNEL_MAP;
  }
  const candidate = value as Record<AudioInputChannel, unknown>;
  const left = candidate.left === 'patient' ? 'patient' : candidate.left === 'doctor' ? 'doctor' : null;
  const right = candidate.right === 'patient' ? 'patient' : candidate.right === 'doctor' ? 'doctor' : null;
  if (!left || !right || left === right) {
    return DEFAULT_SPEAKER_CHANNEL_MAP;
  }
  return { left, right };
}

export function loadSpeakerChannelMapPreference(): SpeakerChannelMap {
  if (typeof window === 'undefined') {
    return DEFAULT_SPEAKER_CHANNEL_MAP;
  }
  try {
    return normalizeSpeakerChannelMap(JSON.parse(window.localStorage.getItem(SPEAKER_CHANNEL_MAP_STORAGE_KEY) ?? 'null'));
  } catch {
    return DEFAULT_SPEAKER_CHANNEL_MAP;
  }
}

export function saveSpeakerChannelMapPreference(map: SpeakerChannelMap): void {
  if (typeof window === 'undefined') {
    return;
  }
  window.localStorage.setItem(SPEAKER_CHANNEL_MAP_STORAGE_KEY, JSON.stringify(normalizeSpeakerChannelMap(map)));
}

export function channelLabel(channel: AudioInputChannel): string {
  return channel === 'left' ? 'Left / Channel 1' : 'Right / Channel 2';
}

export function hasCompleteChannelAudioPaths(paths: ChannelAudioPaths | null | undefined): paths is Record<AudioInputChannel, string> {
  return Boolean(paths?.left && paths.right);
}

export function hasCompleteSpeakerReferencePaths(
  paths: SpeakerReferenceAudioPaths | null | undefined
): paths is Record<SpeakerChannelRole, string> {
  return Boolean(paths?.doctor && paths.patient);
}

/** Render seconds as a zero-padded HH:MM:SS timer string (DM Mono display). */
export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (value: number) => value.toString().padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/** Map a recorded MIME type to a sensible file extension for storage. */
export function audioExtensionForMimeType(mimeType: string | null | undefined): string {
  if (!mimeType) return 'webm';
  if (mimeType.includes('webm')) return 'webm';
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('mp4') || mimeType.includes('m4a')) return 'm4a';
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'mp3';
  if (mimeType.includes('wav')) return 'wav';
  return 'webm';
}

export function buildConsultationAudioPath(
  doctorId: string,
  appointmentId: string,
  mimeType: string | null | undefined
): string {
  const extension = audioExtensionForMimeType(mimeType);
  return `${doctorId}/${appointmentId}/${crypto.randomUUID()}.${extension}`;
}

export function buildConsultationChannelAudioPath(
  doctorId: string,
  appointmentId: string,
  channel: AudioInputChannel,
  mimeType: string | null | undefined
): string {
  const extension = audioExtensionForMimeType(mimeType);
  return `${doctorId}/${appointmentId}/${crypto.randomUUID()}-${channel}.${extension}`;
}

export function buildConsultationSpeakerReferenceAudioPath(
  doctorId: string,
  appointmentId: string,
  speaker: SpeakerChannelRole,
  mimeType: string | null | undefined
): string {
  const extension = audioExtensionForMimeType(mimeType);
  const label = speaker === 'doctor' ? 'tx1-doctor' : 'tx2-patient';
  return `${doctorId}/${appointmentId}/speaker-references/${crypto.randomUUID()}-${label}.${extension}`;
}

/**
 * Upload the captured consultation audio to the private, encrypted
 * `consultation-audio` bucket. Returns the storage path for signed-URL access.
 */
export async function uploadConsultationAudio(input: {
  doctorId: string;
  appointmentId: string;
  blob: Blob;
}): Promise<{ path: string; mimeType: string; size: number }> {
  const mimeType = input.blob.type || 'audio/webm';
  const path = buildConsultationAudioPath(input.doctorId, input.appointmentId, mimeType);
  const { error } = await supabase.storage.from(CONSULTATION_AUDIO_BUCKET).upload(path, input.blob, {
    cacheControl: '3600',
    upsert: false,
    contentType: mimeType,
  });

  if (error) {
    throw error;
  }

  return { path, mimeType, size: input.blob.size };
}

export async function uploadConsultationChannelAudio(input: {
  doctorId: string;
  appointmentId: string;
  channel: AudioInputChannel;
  blob: Blob;
}): Promise<{ path: string; mimeType: string; size: number }> {
  const mimeType = input.blob.type || 'audio/webm';
  const path = buildConsultationChannelAudioPath(input.doctorId, input.appointmentId, input.channel, mimeType);
  const { error } = await supabase.storage.from(CONSULTATION_AUDIO_BUCKET).upload(path, input.blob, {
    cacheControl: '3600',
    upsert: false,
    contentType: mimeType,
  });

  if (error) {
    throw error;
  }

  return { path, mimeType, size: input.blob.size };
}

export async function uploadConsultationSpeakerReferenceAudio(input: {
  doctorId: string;
  appointmentId: string;
  speaker: SpeakerChannelRole;
  blob: Blob;
}): Promise<{ path: string; mimeType: string; size: number }> {
  const mimeType = input.blob.type || 'audio/webm';
  const path = buildConsultationSpeakerReferenceAudioPath(input.doctorId, input.appointmentId, input.speaker, mimeType);
  const { error } = await supabase.storage.from(CONSULTATION_AUDIO_BUCKET).upload(path, input.blob, {
    cacheControl: '3600',
    upsert: false,
    contentType: mimeType,
  });

  if (error) {
    throw error;
  }

  return { path, mimeType, size: input.blob.size };
}

/** Create a short-lived signed URL so the doctor can replay the audio. */
export async function createConsultationAudioSignedUrl(
  path: string,
  expiresInSeconds = 60 * 10
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(CONSULTATION_AUDIO_BUCKET)
    .createSignedUrl(path, expiresInSeconds);
  if (error) {
    throw error;
  }
  return data.signedUrl;
}

// ---------------------------------------------------------------------------
// Normalizers (pure, unit-testable)
// ---------------------------------------------------------------------------

const asString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()) : [];

export function normalizeTranscriptSegments(value: unknown): TranscriptSegment[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((raw): TranscriptSegment | null => {
      if (!raw || typeof raw !== 'object') {
        return null;
      }
      const candidate = raw as Record<string, unknown>;
      const text = asString(candidate.text);
      if (!text) {
        return null;
      }
      const speakerRaw = typeof candidate.speaker === 'string' ? candidate.speaker.toLowerCase() : 'unknown';
      const speaker = (VALID_SPEAKERS.has(speakerRaw as TranscriptSpeaker)
        ? speakerRaw
        : 'unknown') as TranscriptSpeaker;
      const startMs = typeof candidate.start_ms === 'number' ? candidate.start_ms : 0;
      const endMs = typeof candidate.end_ms === 'number' ? candidate.end_ms : startMs;
      const confidence =
        typeof candidate.confidence === 'number' ? Math.max(0, Math.min(1, candidate.confidence)) : 1;
      return { speaker, start_ms: startMs, end_ms: endMs, text, confidence };
    })
    .filter((segment): segment is TranscriptSegment => segment !== null);
}

export function normalizeClinicalNoteMedications(value: unknown): ClinicalNoteMedication[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((raw): ClinicalNoteMedication | null => {
      if (!raw || typeof raw !== 'object') return null;
      const candidate = raw as Record<string, unknown>;
      const name = asString(candidate.name);
      if (!name) return null;
      return {
        name,
        dosage: asString(candidate.dosage),
        frequency: asString(candidate.frequency),
        notes: asString(candidate.notes),
      };
    })
    .filter((item): item is ClinicalNoteMedication => item !== null);
}

export function normalizeClinicalNoteDiagnoses(value: unknown): ClinicalNoteDiagnosis[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((raw): ClinicalNoteDiagnosis | null => {
      if (!raw || typeof raw !== 'object') return null;
      const candidate = raw as Record<string, unknown>;
      const description = asString(candidate.description);
      if (!description) return null;
      return { description, icd10_code: asString(candidate.icd10_code) };
    })
    .filter((item): item is ClinicalNoteDiagnosis => item !== null);
}

export function normalizeClinicalNoteFollowUp(value: unknown): ClinicalNoteFollowUp[] {
  if (!Array.isArray(value)) return [];
  const validCategories = new Set<ClinicalNoteFollowUp['category']>([
    'lab_order',
    'referral',
    'appointment',
    'other',
  ]);
  return value
    .map((raw): ClinicalNoteFollowUp | null => {
      if (!raw || typeof raw !== 'object') return null;
      const candidate = raw as Record<string, unknown>;
      const action = asString(candidate.action);
      if (!action) return null;
      const category =
        typeof candidate.category === 'string' && validCategories.has(candidate.category as ClinicalNoteFollowUp['category'])
          ? (candidate.category as ClinicalNoteFollowUp['category'])
          : 'other';
      return { action, category };
    })
    .filter((item): item is ClinicalNoteFollowUp => item !== null);
}

export function normalizeSmartSuggestions(value: unknown): SmartSuggestion[] {
  if (!Array.isArray(value)) return [];
  const validKinds = new Set<SmartSuggestion['kind']>([
    'lab_order',
    'medication',
    'allergy',
    'referral',
    'follow_up',
  ]);
  return value
    .map((raw, index): SmartSuggestion | null => {
      if (!raw || typeof raw !== 'object') return null;
      const candidate = raw as Record<string, unknown>;
      const label = asString(candidate.label);
      if (!label) return null;
      const kind =
        typeof candidate.kind === 'string' && validKinds.has(candidate.kind as SmartSuggestion['kind'])
          ? (candidate.kind as SmartSuggestion['kind'])
          : 'follow_up';
      const suggestionValue =
        candidate.value && typeof candidate.value === 'object'
          ? (candidate.value as Record<string, unknown>)
          : {};
      return {
        id: asString(candidate.id) ?? `suggestion-${index}`,
        kind,
        label,
        detail: asString(candidate.detail),
        value: suggestionValue,
      };
    })
    .filter((item): item is SmartSuggestion => item !== null);
}

// ---------------------------------------------------------------------------
// Edge Function invocation
// ---------------------------------------------------------------------------

export interface ScribeTranscribeResult {
  transcript: ConsultationTranscript;
  durationSeconds: number;
  languageDetected: string | null;
}

/** Azure batch transcription outlasts one request; the function asks the client to call again. */
interface ScribeTranscribePending {
  status: 'processing';
  retryAfterMs?: number;
}

const TRANSCRIPTION_POLL_LIMIT_MS = 15 * 60 * 1000;
const DEFAULT_TRANSCRIPTION_RETRY_MS = 5000;

const isTranscriptionPending = (value: unknown): value is ScribeTranscribePending =>
  Boolean(value && typeof value === 'object' && (value as { status?: unknown }).status === 'processing');

const transcriptionRetryDelay = (pending: ScribeTranscribePending) =>
  typeof pending.retryAfterMs === 'number'
    ? Math.min(15000, Math.max(1000, pending.retryAfterMs))
    : DEFAULT_TRANSCRIPTION_RETRY_MS;

export interface ScribeGenerateNoteResult {
  note: AiClinicalNote;
}

export interface ScribeSuggestionsResult {
  suggestions: SmartSuggestion[];
}

const getFriendlyScribeError = async (error: unknown): Promise<string> => {
  if (error instanceof FunctionsHttpError) {
    const status = error.context.status;
    try {
      const body = await error.context.clone().json();
      if (body?.code === 'scribe_consent_required') {
        return i18n.t('ai.errors.scribeConsentRequired', {
          defaultValue: "Record the patient's consent before using the AI Scribe for this consultation.",
        });
      }
      if (body && typeof body.error === 'string' && body.error.trim().length > 0) {
        return body.error.trim();
      }
    } catch {
      // fall through to status messaging
    }
    if (status === 401 || status === 403) {
      return i18n.t('ai.errors.sessionExpired', {
        defaultValue: 'Your session expired while contacting the AI scribe. Refresh and try again.',
      });
    }
    if (status >= 500) {
      return i18n.t('ai.errors.serviceUnavailable', {
        defaultValue: 'The AI scribe service is temporarily unavailable. Please try again shortly.',
      });
    }
  }
  if (error instanceof FunctionsFetchError || error instanceof FunctionsRelayError) {
    return i18n.t('ai.errors.network', {
      defaultValue: 'We could not reach the AI scribe service. Check your connection and try again.',
    });
  }
  return i18n.t('ai.errors.generic', {
    defaultValue: 'We could not complete the AI scribe request. Please try again.',
  });
};

async function invokeScribe<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('consultation-scribe', { body });
  if (error) {
    if (await readContentFilteredBody(error)) {
      throw new AiContentFilteredError(
        i18n.t('ai.contentFiltered.scribe', {
          defaultValue: "The AI couldn't complete this request because of Microsoft's content restrictions.",
        })
      );
    }
    throw new Error(await getFriendlyScribeError(error));
  }
  if (!data || typeof data !== 'object') {
    throw new Error(
      i18n.t('ai.errors.invalidScribeResponse', {
        defaultValue: 'The AI scribe returned an invalid response.',
      })
    );
  }
  return data as T;
}

export async function transcribeConsultation(input: {
  recordingId: string;
  speakerChannelMap?: SpeakerChannelMap | null;
  channelAudioPaths?: ChannelAudioPaths | null;
  speakerReferencePaths?: SpeakerReferenceAudioPaths | null;
  audioChannelCount?: number | null;
  scribeInputMode?: ConsultationScribeInputMode | null;
}): Promise<ScribeTranscribeResult> {
  const body = {
    task: 'transcribe',
    recordingId: input.recordingId,
    speakerChannelMap: input.speakerChannelMap ?? null,
    channelAudioPaths: input.channelAudioPaths ?? null,
    speakerReferencePaths: input.speakerReferencePaths ?? null,
    audioChannelCount: input.audioChannelCount ?? null,
    scribeInputMode: input.scribeInputMode ?? null,
  };
  const startedAt = Date.now();
  let response = await invokeScribe<ScribeTranscribeResult | ScribeTranscribePending>(body);
  while (isTranscriptionPending(response)) {
    if (Date.now() - startedAt > TRANSCRIPTION_POLL_LIMIT_MS) {
      throw new Error(
        i18n.t('ai.errors.transcriptionTimeout', {
          defaultValue: 'Transcription is taking longer than expected. Please try again in a few minutes.',
        })
      );
    }
    const delayMs = transcriptionRetryDelay(response);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    response = await invokeScribe<ScribeTranscribeResult | ScribeTranscribePending>(body);
  }
  const result = response;
  return {
    ...result,
    transcript: {
      ...result.transcript,
      segments: normalizeTranscriptSegments(result.transcript?.segments),
    },
  };
}

export async function generateClinicalNote(input: {
  recordingId: string;
  promptTemplate?: ClinicalNotePromptTemplate;
  outputLanguage?: ClinicalNoteOutputLanguage;
  customInstructions?: string | null;
  transcriptOverride?: string | null;
}): Promise<ScribeGenerateNoteResult> {
  const result = await invokeScribe<ScribeGenerateNoteResult>({
    task: 'generate_note',
    recordingId: input.recordingId,
    promptTemplate: input.promptTemplate ?? 'general',
    outputLanguage: input.outputLanguage ?? 'en',
    customInstructions: input.customInstructions ?? null,
    transcriptOverride: input.transcriptOverride ?? null,
  });
  const note = result.note;
  return {
    note: {
      ...note,
      symptoms: asStringArray(note?.symptoms),
      medications: normalizeClinicalNoteMedications(note?.medications),
      diagnoses: normalizeClinicalNoteDiagnoses(note?.diagnoses),
      follow_up: normalizeClinicalNoteFollowUp(note?.follow_up),
      education_points: asStringArray(note?.education_points),
    },
  };
}

export async function extractSmartSuggestions(input: {
  recordingId: string;
}): Promise<ScribeSuggestionsResult> {
  const result = await invokeScribe<ScribeSuggestionsResult>({
    task: 'suggestions',
    recordingId: input.recordingId,
  });
  return { suggestions: normalizeSmartSuggestions(result.suggestions) };
}

// ---------------------------------------------------------------------------
// Live mode (near-real-time chunked transcription + live cues)
// ---------------------------------------------------------------------------

const VALID_CUE_KINDS: ReadonlySet<LiveCueKind> = new Set(['question', 'red_flag', 'reminder']);

export function normalizeLiveCues(value: unknown): LiveCue[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((raw, index): LiveCue | null => {
      if (!raw || typeof raw !== 'object') return null;
      const candidate = raw as Record<string, unknown>;
      const text = asString(candidate.text);
      if (!text) return null;
      const kind =
        typeof candidate.kind === 'string' && VALID_CUE_KINDS.has(candidate.kind as LiveCueKind)
          ? (candidate.kind as LiveCueKind)
          : 'reminder';
      return { id: asString(candidate.id) ?? `cue-${index}`, kind, text };
    })
    .filter((cue): cue is LiveCue => cue !== null);
}

export interface LiveChunkResult {
  text: string;
  language: string | null;
  speaker: TranscriptSpeaker;
  modelUsed: string | null;
}

/**
 * Send a single self-contained audio segment to the scribe Edge Function for
 * transcription. Used by live mode to build a near-real-time transcript. Segments
 * are sent as 16 kHz mono WAV when the browser can decode them, because Azure
 * Speech's real-time API does not accept WebM.
 */
export async function transcribeLiveChunk(input: {
  recordingId: string;
  blob: Blob;
  speakerChannelMap?: SpeakerChannelMap | null;
  sourceChannel?: AudioInputChannel | null;
}): Promise<LiveChunkResult> {
  const formData = new FormData();
  formData.append('recordingId', input.recordingId);
  if (input.speakerChannelMap) {
    formData.append('speakerChannelMap', JSON.stringify(normalizeSpeakerChannelMap(input.speakerChannelMap)));
  }
  if (input.sourceChannel) {
    formData.append('sourceChannel', input.sourceChannel);
  }
  const audio = (await convertAudioBlobToWav(input.blob)) ?? input.blob;
  formData.append('audio', audio, `chunk.${audioExtensionForMimeType(audio.type)}`);

  const { data, error } = await supabase.functions.invoke('consultation-scribe', { body: formData });
  if (error) {
    throw new Error(await getFriendlyScribeError(error));
  }
  const payload = (data ?? {}) as Record<string, unknown>;
  return {
    text: typeof payload.text === 'string' ? payload.text : '',
    language: typeof payload.language === 'string' ? payload.language : null,
    speaker: VALID_SPEAKERS.has(payload.speaker as TranscriptSpeaker) ? (payload.speaker as TranscriptSpeaker) : 'unknown',
    modelUsed: typeof payload.modelUsed === 'string' ? payload.modelUsed : null,
  };
}

export async function fetchLiveCues(input: {
  recordingId: string;
  transcript: string;
  speakerChannelMap?: SpeakerChannelMap | null;
}): Promise<{ cues: LiveCue[] }> {
  const result = await invokeScribe<{ cues: unknown }>({
    task: 'live_cues',
    recordingId: input.recordingId,
    transcript: input.transcript,
    speakerChannelMap: input.speakerChannelMap ?? null,
  });
  return { cues: normalizeLiveCues(result.cues) };
}


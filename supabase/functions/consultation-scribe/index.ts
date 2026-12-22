import { createClient } from 'npm:@supabase/supabase-js@2.49.8';
import {
  AI_CONTENT_FILTERED_CODE,
  AI_CONTENT_FILTERED_STATUS,
  contentFilteredBody,
  contentFilteredLogLine,
  isContentFilteredError,
} from '../_shared/ai-content-filter.ts';
import { createChatCompletion, readChatModelConfig, type ChatModelConfig } from '../_shared/ai-provider.ts';
import {
  deleteBatchTranscription,
  fetchBatchTranscriptionResult,
  getBatchTranscriptionStatus,
  isAzureBatchJobId,
  isWavAudio,
  submitBatchTranscription,
  transcribeShortAudio,
} from '../_shared/azure-speech.ts';
import {
  labelSegmentsBySpeaker,
  segmentsForChannel,
  type SpeakerChannelRole,
  type TranscriptSegment,
  type TranscriptSpeaker,
} from '../_shared/consultation-transcript.ts';
import {
  hasValidScribeConsent,
  SCRIBE_CONSENT_REQUIRED_CODE,
  SCRIBE_CONSENT_REQUIRED_MESSAGE,
  type ScribeConsentRecording,
  type ScribeConsentRow,
} from '../_shared/scribe-consent.ts';
import {
  liveSpeechModelLabel,
  readSpeechConfig,
  speechModelLabel,
  toPublicStorageUrl,
  transcribeWithWhisper,
  type AzureSpeechConfig,
  type SpeechConfig,
  type SpeechTranscript,
  type WhisperSpeechConfig,
} from '../_shared/speech-to-text.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

type TaskType = 'transcribe' | 'generate_note' | 'suggestions' | 'live_transcribe_chunk' | 'live_cues';
type AudioInputChannel = 'left' | 'right';
type SpeakerChannelMap = Record<AudioInputChannel, SpeakerChannelRole>;
type ChannelAudioPaths = Partial<Record<AudioInputChannel, string>>;
type SpeakerReferencePaths = Partial<Record<SpeakerChannelRole, string>>;
type ConsultationScribeInputMode = 'stereo_separated' | 'voice_context';

interface RequestBody {
  task?: TaskType;
  recordingId?: string;
  promptTemplate?: string;
  outputLanguage?: string;
  customInstructions?: string | null;
  transcriptOverride?: string | null;
  transcript?: string | null;
  speakerChannelMap?: unknown;
  channelAudioPaths?: unknown;
  speakerReferencePaths?: unknown;
  audioChannelCount?: number | null;
  scribeInputMode?: unknown;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const AUDIO_EXTENSION_BY_MIME: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
};

const fileNameForMime = (mime: string | null): string => {
  const ext = (mime && AUDIO_EXTENSION_BY_MIME[mime]) || 'webm';
  return `consultation.${ext}`;
};

const extractFirstJsonObject = (value: string): Record<string, unknown> => {
  const match = value.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error('AI response did not include valid JSON.');
  }
  return JSON.parse(match[0]) as Record<string, unknown>;
};

const asString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
    : [];

const DEFAULT_SPEAKER_CHANNEL_MAP: SpeakerChannelMap = { left: 'doctor', right: 'patient' };
const AUDIO_CHANNELS: readonly AudioInputChannel[] = ['left', 'right'];

const normalizeSpeakerChannelMap = (value: unknown): SpeakerChannelMap => {
  if (!value || typeof value !== 'object') {
    return DEFAULT_SPEAKER_CHANNEL_MAP;
  }
  const candidate = value as Record<AudioInputChannel, unknown>;
  const left = candidate.left === 'doctor' || candidate.left === 'patient' ? candidate.left : null;
  const right = candidate.right === 'doctor' || candidate.right === 'patient' ? candidate.right : null;
  if (!left || !right || left === right) {
    return DEFAULT_SPEAKER_CHANNEL_MAP;
  }
  return { left, right };
};

const parseSpeakerChannelMap = (value: FormDataEntryValue | null): SpeakerChannelMap | null => {
  if (typeof value !== 'string') {
    return null;
  }
  try {
    return normalizeSpeakerChannelMap(JSON.parse(value));
  } catch {
    return null;
  }
};

const normalizeChannelAudioPaths = (value: unknown): ChannelAudioPaths => {
  if (!value || typeof value !== 'object') {
    return {};
  }
  const candidate = value as Record<AudioInputChannel, unknown>;
  return AUDIO_CHANNELS.reduce<ChannelAudioPaths>((acc, channel) => {
    const path = asString(candidate[channel]);
    if (path) {
      acc[channel] = path;
    }
    return acc;
  }, {});
};

const hasCompleteChannelAudioPaths = (paths: ChannelAudioPaths): paths is Record<AudioInputChannel, string> =>
  Boolean(paths.left && paths.right);

const normalizeSpeakerReferencePaths = (value: unknown): SpeakerReferencePaths => {
  if (!value || typeof value !== 'object') {
    return {};
  }
  const candidate = value as Record<SpeakerChannelRole, unknown>;
  const paths: SpeakerReferencePaths = {};
  const doctorPath = asString(candidate.doctor);
  const patientPath = asString(candidate.patient);
  if (doctorPath) {
    paths.doctor = doctorPath;
  }
  if (patientPath) {
    paths.patient = patientPath;
  }
  return paths;
};

const hasCompleteSpeakerReferencePaths = (
  paths: SpeakerReferencePaths
): paths is Record<SpeakerChannelRole, string> => Boolean(paths.doctor && paths.patient);

const normalizeScribeInputMode = (value: unknown): ConsultationScribeInputMode | null => {
  if (value === 'stereo_separated' || value === 'voice_context') {
    return value;
  }
  return null;
};

const speakerLabel = (speaker: TranscriptSpeaker): string => {
  if (speaker === 'doctor') return 'Doctor';
  if (speaker === 'patient') return 'Patient';
  return 'Speaker';
};

type VoiceReferenceTranscripts = Partial<Record<SpeakerChannelRole, string>>;

type SupabaseClientLike = ReturnType<typeof createClient>;

const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const mergeRecordingMetadata = (
  current: unknown,
  patch: Record<string, unknown>
): Record<string, unknown> => ({
  ...(asObject(current) ?? {}),
  ...patch,
});

type SpeechSourceKey = 'mixed' | 'left' | 'right' | 'doctorReference' | 'patientReference';

interface SpeechSource {
  path: string;
  /** Mixed doctor + patient audio that the speech service should split into voices. */
  diarize: boolean;
  /** Reference samples are optional context; every other source must transcribe. */
  required: boolean;
}

type SpeechSources = Partial<Record<SpeechSourceKey, SpeechSource>>;
type SpeechSourceResult = SpeechTranscript | { error: string };
type SpeechSourceResults = Partial<Record<SpeechSourceKey, SpeechSourceResult>>;

interface SpeechJob {
  key: SpeechSourceKey;
  source: SpeechSource;
  jobId: string;
}

const PENDING_SPEECH_JOBS_KEY = 'pendingSpeechJobs';
/** Set while the last note draft was blocked by the AI content filter; the UI reads it after a reload. */
const NOTE_GENERATION_BLOCK_KEY = 'noteGenerationBlocked';
const SIGNED_AUDIO_URL_TTL_SECONDS = 60 * 60;
const BATCH_POLL_INTERVAL_MS = 3000;
const TRANSCRIPTION_RETRY_AFTER_MS = 5000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

const isSpeechTranscript = (value: SpeechSourceResult | undefined): value is SpeechTranscript =>
  Boolean(value && !('error' in value));

const sourceEntries = (sources: SpeechSources) =>
  (Object.entries(sources) as Array<[SpeechSourceKey, SpeechSource | undefined]>).filter(
    (entry): entry is [SpeechSourceKey, SpeechSource] => Boolean(entry[1])
  );

const requireTranscript = (results: SpeechSourceResults, key: SpeechSourceKey): SpeechTranscript => {
  const result = results[key];
  if (!isSpeechTranscript(result)) {
    throw new Error(result?.error ?? `No transcript was produced for the ${key} audio.`);
  }
  return result;
};

async function transcribeSourcesWithWhisper(args: {
  config: WhisperSpeechConfig;
  adminClient: SupabaseClientLike;
  sources: SpeechSources;
  fallbackMime: string;
}): Promise<SpeechSourceResults> {
  const results: SpeechSourceResults = {};
  await Promise.all(
    sourceEntries(args.sources).map(async ([key, source]) => {
      try {
        const { data: blob, error } = await args.adminClient.storage.from('consultation-audio').download(source.path);
        if (error) throw error;
        results[key] = await transcribeWithWhisper(
          args.config,
          blob,
          fileNameForMime(blob.type || args.fallbackMime),
          'Whisper transcription'
        );
      } catch (error) {
        if (source.required) throw error;
        results[key] = { error: errorMessage(error, 'Transcription failed.') };
      }
    })
  );
  return results;
}

const readPendingSpeechJobs = (metadata: unknown, sources: SpeechSources): SpeechJob[] | null => {
  const pending = asObject(asObject(metadata)?.[PENDING_SPEECH_JOBS_KEY]);
  const pendingPaths = asObject(pending?.sources);
  const pendingJobs = asObject(pending?.jobs);
  if (!pendingPaths || !pendingJobs) return null;
  const entries = sourceEntries(sources);
  if (entries.length !== Object.keys(pendingPaths).length) return null;
  const jobs: SpeechJob[] = [];
  for (const [key, source] of entries) {
    const jobId = pendingJobs[key];
    if (pendingPaths[key] !== source.path || !isAzureBatchJobId(jobId)) return null;
    jobs.push({ key, source, jobId });
  }
  return jobs;
};

/**
 * Azure batch transcription is asynchronous and can outlast one Edge Function request. Job ids are
 * kept on the recording so a repeated `transcribe` call resumes polling instead of resubmitting.
 * Returns null while the jobs are still running.
 */
async function transcribeSourcesWithAzure(args: {
  config: AzureSpeechConfig;
  adminClient: SupabaseClientLike;
  recording: Record<string, unknown>;
  sources: SpeechSources;
  publicStorageUrl: string | null;
}): Promise<SpeechSourceResults | null> {
  const updatePendingJobs = (value: unknown) =>
    args.adminClient
      .from('consultation_recordings')
      .update({ metadata: mergeRecordingMetadata(args.recording.metadata, { [PENDING_SPEECH_JOBS_KEY]: value }) })
      .eq('id', String(args.recording.id));

  const submitJobs = async (): Promise<SpeechJob[]> => {
    const submitted = await Promise.all(
      sourceEntries(args.sources).map(async ([key, source]) => {
        const { data, error } = await args.adminClient.storage
          .from('consultation-audio')
          .createSignedUrl(source.path, SIGNED_AUDIO_URL_TTL_SECONDS);
        if (error) throw error;
        const jobId = await submitBatchTranscription(args.config, {
          audioUrl: toPublicStorageUrl(data.signedUrl, args.publicStorageUrl),
          diarize: source.diarize,
          displayName: `ceenaix-${String(args.recording.id)}-${key}`,
        });
        return { key, source, jobId };
      })
    );
    await updatePendingJobs({
      sources: Object.fromEntries(submitted.map((job) => [job.key, job.source.path])),
      jobs: Object.fromEntries(submitted.map((job) => [job.key, job.jobId])),
      submittedAt: new Date().toISOString(),
    });
    return submitted;
  };

  const jobs = readPendingSpeechJobs(args.recording.metadata, args.sources) ?? (await submitJobs());
  const deadline = Date.now() + args.config.batchWaitMs;

  for (;;) {
    const statuses = await Promise.all(jobs.map((job) => getBatchTranscriptionStatus(args.config, job.jobId)));
    if (statuses.some((status) => status.status === 'running')) {
      if (Date.now() + BATCH_POLL_INTERVAL_MS > deadline) return null;
      await sleep(BATCH_POLL_INTERVAL_MS);
      continue;
    }

    const results: SpeechSourceResults = {};
    await Promise.all(
      jobs.map(async (job, index) => {
        const status = statuses[index];
        try {
          if (status.status === 'failed') throw new Error(status.error);
          results[job.key] = await fetchBatchTranscriptionResult(args.config, job.jobId);
        } catch (error) {
          results[job.key] = { error: errorMessage(error, 'Azure Speech transcription failed.') };
        }
      })
    );
    await Promise.all(jobs.map((job) => deleteBatchTranscription(args.config, job.jobId).catch(() => undefined)));
    await updatePendingJobs(null);

    const failedRequired = jobs.find((job) => job.source.required && !isSpeechTranscript(results[job.key]));
    if (failedRequired) {
      requireTranscript(results, failedRequired.key);
    }
    return results;
  }
}

async function relabelSegmentsWithVoiceReferences(args: {
  chat: ChatModelConfig;
  segments: TranscriptSegment[];
  voiceClusters: Array<number | null>;
  referenceTranscripts: VoiceReferenceTranscripts;
}): Promise<TranscriptSegment[]> {
  if (args.segments.length === 0) {
    return args.segments;
  }

  const hasVoiceClusters = args.voiceClusters.some((cluster) => cluster !== null);
  const schema = '{"segments":[{"index":0,"speaker":"doctor|patient|unknown"}]}';
  const systemPrompt = [
    'You assign speaker labels for a doctor-patient consultation transcript.',
    'Doctor is TX1. Patient is TX2.',
    'Short setup reference samples were captured separately before the consultation and transcribed as text hints.',
    'Use the setup reference text and conversation context to choose Doctor, Patient, or unknown for each segment.',
    'Do not claim voice biometric matching or hardware signal separation; the browser provided mixed audio for the consultation.',
    hasVoiceClusters
      ? 'Segments tagged [voice S1] or [voice S2] were grouped by the speech service speaker diarization. Segments sharing a tag are almost always the same person, so label them consistently unless the wording clearly contradicts it.'
      : '',
    'Only label a segment Doctor or Patient when supported by wording, role, turn context, or the reference text. Otherwise use unknown.',
    `Return strict JSON matching: ${schema}`,
  ]
    .filter(Boolean)
    .join('\n');

  const segmentLines = args.segments
    .map((segment, index) => {
      const cluster = args.voiceClusters[index];
      const voiceTag = typeof cluster === 'number' ? ` [voice S${cluster}]` : '';
      return `${index}. [${segment.start_ms}-${segment.end_ms}ms]${voiceTag} ${segment.text}`;
    })
    .join('\n');

  const completion = await createChatCompletion(
    args.chat,
    {
      temperature: 0.1,
      jsonResponse: true,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            `Doctor / TX1 setup reference transcript: ${args.referenceTranscripts.doctor ?? 'not available'}`,
            `Patient / TX2 setup reference transcript: ${args.referenceTranscripts.patient ?? 'not available'}`,
            '',
            'Consultation segments:',
            segmentLines,
          ].join('\n'),
        },
      ],
    },
    { errorLabel: 'Voice-reference speaker labeling' }
  );

  const content = completion.content;
  if (!content?.trim()) {
    return args.segments;
  }

  const parsed = extractFirstJsonObject(content);
  const labels = Array.isArray(parsed.segments) ? parsed.segments : [];
  const speakerByIndex = new Map<number, TranscriptSpeaker>();
  labels.forEach((raw) => {
    const item = asObject(raw);
    const index = typeof item?.index === 'number' ? item.index : null;
    const speaker = item?.speaker;
    if (
      index !== null &&
      Number.isInteger(index) &&
      index >= 0 &&
      index < args.segments.length &&
      (speaker === 'doctor' || speaker === 'patient' || speaker === 'unknown')
    ) {
      speakerByIndex.set(index, speaker);
    }
  });

  return args.segments.map((segment, index) => ({
    ...segment,
    speaker: speakerByIndex.get(index) ?? segment.speaker,
  }));
}

const loadRecordingForDoctor = async (
  adminClient: SupabaseClientLike,
  recordingId: string,
  doctorId: string
) => {
  const { data, error } = await adminClient
    .from('consultation_recordings')
    .select('*')
    .eq('id', recordingId)
    .eq('doctor_id', doctorId)
    .eq('is_deleted', false)
    .maybeSingle();
  if (error) throw error;
  return data;
};

const recordingHasConsent = async (
  adminClient: SupabaseClientLike,
  recording: ScribeConsentRecording
): Promise<boolean> => {
  const { data, error } = await adminClient
    .from('consultation_consent_log')
    .select('recording_id, appointment_id, doctor_id, patient_id, informed_patient, verbal_consent')
    .eq('recording_id', recording.id);
  if (error) throw error;
  return hasValidScribeConsent((data ?? []) as ScribeConsentRow[], recording);
};

const logAudit = async (
  adminClient: SupabaseClientLike,
  entry: { recordingId: string | null; appointmentId: string | null; actorId: string; action: string; metadata?: Record<string, unknown>; ip?: string | null }
) => {
  await adminClient.from('consultation_recordings_audit').insert({
    recording_id: entry.recordingId,
    appointment_id: entry.appointmentId,
    actor_id: entry.actorId,
    action: entry.action,
    metadata: entry.metadata ?? {},
    ip_address: entry.ip ?? null,
  });
};

type TranscriptionOutcome =
  | { status: 'processing'; retryAfterMs: number }
  | { status: 'completed'; transcript: unknown; durationSeconds: number; languageDetected: string | null };

async function runTranscription(args: {
  speech: SpeechConfig;
  chat: ChatModelConfig;
  adminClient: SupabaseClientLike;
  recording: Record<string, unknown>;
  speakerChannelMap: SpeakerChannelMap | null;
  channelAudioPaths: ChannelAudioPaths;
  speakerReferencePaths: SpeakerReferencePaths;
  scribeInputMode: ConsultationScribeInputMode;
  publicStorageUrl: string | null;
}): Promise<TranscriptionOutcome> {
  const recording = args.recording;
  const storagePath = asString(recording.audio_storage_path);
  if (!storagePath) {
    throw new Error('This recording has no uploaded audio to transcribe.');
  }

  const mime = asString(recording.audio_mime_type) ?? 'audio/webm';
  const channelMap = args.speakerChannelMap;
  const channelPaths = args.channelAudioPaths;
  const referencePaths = args.speakerReferencePaths;
  const useChannelSplit = Boolean(
    args.scribeInputMode === 'stereo_separated' &&
    channelMap &&
    hasCompleteChannelAudioPaths(channelPaths)
  );
  const useVoiceReferences = !useChannelSplit && hasCompleteSpeakerReferencePaths(referencePaths);

  let sources: SpeechSources = { mixed: { path: storagePath, diarize: true, required: true } };
  if (useChannelSplit && hasCompleteChannelAudioPaths(channelPaths)) {
    sources = {
      left: { path: channelPaths.left, diarize: false, required: true },
      right: { path: channelPaths.right, diarize: false, required: true },
    };
  } else if (useVoiceReferences && hasCompleteSpeakerReferencePaths(referencePaths)) {
    sources = {
      ...sources,
      doctorReference: { path: referencePaths.doctor, diarize: false, required: false },
      patientReference: { path: referencePaths.patient, diarize: false, required: false },
    };
  }

  const results =
    args.speech.provider === 'azure'
      ? await transcribeSourcesWithAzure({
          config: args.speech,
          adminClient: args.adminClient,
          recording,
          sources,
          publicStorageUrl: args.publicStorageUrl,
        })
      : await transcribeSourcesWithWhisper({
          config: args.speech,
          adminClient: args.adminClient,
          sources,
          fallbackMime: mime,
        });
  if (!results) {
    return { status: 'processing', retryAfterMs: TRANSCRIPTION_RETRY_AFTER_MS };
  }

  const baseModel = speechModelLabel(args.speech);
  let fullText = '';
  let language: string | null = null;
  let durationSeconds = 0;
  let segments: TranscriptSegment[] = [];
  let modelUsed = baseModel;
  let diarized = false;
  let referenceTranscripts: VoiceReferenceTranscripts = {};
  let voiceReferenceLabelingApplied = false;
  let voiceReferenceLabelingError: string | null = null;
  const labeledText = (items: TranscriptSegment[]) =>
    items.map((segment) => `${speakerLabel(segment.speaker)}: ${segment.text}`).join('\n');

  if (useChannelSplit && channelMap) {
    const channelTranscripts = AUDIO_CHANNELS.map((channel) => ({
      channel,
      transcript: requireTranscript(results, channel),
    }));
    segments = channelTranscripts
      .flatMap(({ channel, transcript }) => segmentsForChannel(transcript, channelMap[channel]))
      .sort((a, b) => a.start_ms - b.start_ms || speakerLabel(a.speaker).localeCompare(speakerLabel(b.speaker)));
    fullText = labeledText(segments);
    language = channelTranscripts.find(({ transcript }) => transcript.language)?.transcript.language ?? null;
    durationSeconds = Math.max(...channelTranscripts.map(({ transcript }) => transcript.durationSeconds), 0);
    modelUsed = `${baseModel}-channel-split`;
  } else {
    const transcript = requireTranscript(results, 'mixed');
    language = transcript.language;
    durationSeconds = transcript.durationSeconds;
    segments = labelSegmentsBySpeaker(transcript.segments);
    diarized = transcript.segments.some((segment) => segment.speakerId !== null);
    fullText = diarized ? labeledText(segments) : asString(transcript.text) ?? '';
    if (diarized) {
      modelUsed = `${baseModel}-diarized`;
    }
    if (useVoiceReferences && segments.length > 0) {
      try {
        const doctorReference = requireTranscript(results, 'doctorReference');
        const patientReference = requireTranscript(results, 'patientReference');
        referenceTranscripts = {
          ...(asString(doctorReference.text) ? { doctor: doctorReference.text } : {}),
          ...(asString(patientReference.text) ? { patient: patientReference.text } : {}),
        };
        segments = await relabelSegmentsWithVoiceReferences({
          chat: args.chat,
          segments,
          voiceClusters: transcript.segments.map((segment) => segment.speakerId),
          referenceTranscripts,
        });
        fullText = labeledText(segments);
        modelUsed = `${baseModel}-voice-reference-context`;
        voiceReferenceLabelingApplied = true;
      } catch (error) {
        voiceReferenceLabelingError = errorMessage(error, 'Voice-reference labeling failed.');
      }
    }
  }

  const { data: existingTranscript } = await args.adminClient
    .from('consultation_transcripts')
    .select('id')
    .eq('recording_id', recording.id)
    .maybeSingle();

  const transcriptPayload = {
    recording_id: recording.id,
    full_text: fullText,
    segments,
    language,
    model_used: modelUsed,
  };

  const { data: transcript, error: transcriptError } = existingTranscript
    ? await args.adminClient
        .from('consultation_transcripts')
        .update(transcriptPayload)
        .eq('id', existingTranscript.id)
        .select('*')
        .single()
    : await args.adminClient
        .from('consultation_transcripts')
        .insert(transcriptPayload)
        .select('*')
        .single();

  if (transcriptError) {
    throw transcriptError;
  }

  await args.adminClient
    .from('consultation_recordings')
    .update({
      language_detected: language,
      duration_seconds: durationSeconds || recording.duration_seconds || 0,
      status: 'ready',
      metadata: mergeRecordingMetadata(recording.metadata, {
        scribeInputMode: args.scribeInputMode,
        stereoSeparated: useChannelSplit,
        channelAudioPaths: useChannelSplit ? args.channelAudioPaths : {},
        speakerReferencePaths: args.speakerReferencePaths,
        speakerReferenceLabels: { doctor: 'TX1', patient: 'TX2' },
        speakerReferencesAttached: hasCompleteSpeakerReferencePaths(args.speakerReferencePaths),
        speechProvider: args.speech.provider,
        speechDiarization: diarized,
        [PENDING_SPEECH_JOBS_KEY]: null,
        voiceReferenceLabeling: {
          applied: voiceReferenceLabelingApplied,
          providerLevelVoiceEmbeddings: false,
          error: voiceReferenceLabelingError,
          referenceTranscriptsAvailable: {
            doctor: Boolean(referenceTranscripts.doctor),
            patient: Boolean(referenceTranscripts.patient),
          },
        },
      }),
    })
    .eq('id', recording.id);

  return { status: 'completed', transcript, durationSeconds, languageDetected: language };
}

const loadPatientHistoryContext = async (adminClient: SupabaseClientLike, patientId: string) => {
  const [{ data: conditions }, { data: allergies }] = await Promise.all([
    adminClient
      .from('medical_conditions')
      .select('condition_name, status')
      .eq('patient_id', patientId)
      .eq('is_deleted', false),
    adminClient
      .from('allergies')
      .select('allergen, severity, reaction')
      .eq('patient_id', patientId)
      .eq('is_deleted', false),
  ]);

  const conditionLines = (conditions ?? [])
    .map((row) => [row.condition_name, row.status].filter(Boolean).join(' | '))
    .filter(Boolean);
  const allergyLines = (allergies ?? [])
    .map((row) => [row.allergen, row.severity, row.reaction].filter(Boolean).join(' | '))
    .filter(Boolean);

  return [
    conditionLines.length ? `Known conditions:\n- ${conditionLines.join('\n- ')}` : 'Known conditions: none recorded',
    allergyLines.length ? `Known allergies:\n- ${allergyLines.join('\n- ')}` : 'Known allergies: none recorded',
  ].join('\n\n');
};

const templateGuidance = (template: string): string => {
  switch (template) {
    case 'pediatric':
      return 'This is a pediatric consultation. Use age-appropriate framing, include weight-based dosing considerations when mentioned, and note caregiver instructions.';
    case 'cardiology':
      return 'This is a cardiology-focused consultation. Emphasize cardiovascular history, risk factors, ECG/echo findings, and cardiac medications.';
    case 'brief':
      return 'Produce a concise note. Keep each SOAP section to 1-3 short sentences.';
    default:
      return 'Produce a standard, thorough general-practice SOAP note.';
  }
};

async function runNoteGeneration(args: {
  chat: ChatModelConfig;
  adminClient: SupabaseClientLike;
  recording: Record<string, unknown>;
  promptTemplate: string;
  outputLanguage: string;
  customInstructions: string | null;
  transcriptOverride: string | null;
  actorId: string;
}) {
  const recording = args.recording;

  let transcriptText = asString(args.transcriptOverride);
  if (!transcriptText) {
    const { data: transcript, error } = await args.adminClient
      .from('consultation_transcripts')
      .select('full_text')
      .eq('recording_id', recording.id)
      .maybeSingle();
    if (error) throw error;
    transcriptText = asString(transcript?.full_text);
  }

  if (!transcriptText) {
    throw new Error('No transcript is available to generate a clinical note.');
  }

  const patientHistory = await loadPatientHistoryContext(
    args.adminClient,
    recording.patient_id as string
  );
  const outputLanguage = args.outputLanguage === 'ar' ? 'ar' : 'en';
  const languageInstruction =
    outputLanguage === 'ar'
      ? 'Write every free-text field, including chief_complaint, in Modern Standard Arabic, translating from the transcript language when needed. Keep drug names, doses and ICD-10 codes as written.'
      : 'Write every free-text field, including chief_complaint, in English, translating from the transcript language when needed.';

  const schema =
    '{"chief_complaint":"string","soap":{"subjective":"string","objective":"string","assessment":"string","plan":"string"},"symptoms":["string"],"medications":[{"name":"string","dosage":"string|null","frequency":"string|null","notes":"string|null"}],"diagnoses":[{"description":"string","icd10_code":"string|null"}],"follow_up":[{"action":"string","category":"lab_order|referral|appointment|other"}],"education_points":["string"]}';

  const systemPrompt = [
    'You are a clinical scribe assistant for a UAE-licensed physician.',
    'Given a consultation transcript, produce a structured clinical note in SOAP format.',
    'Use the patient\'s chief complaint as stated. Do not invent symptoms, diagnoses, or medications that are not mentioned in the transcript.',
    'Only include an ICD-10 code when you are highly confident; otherwise set icd10_code to null.',
    templateGuidance(args.promptTemplate),
    languageInstruction,
    args.customInstructions ? `Additional doctor instruction: ${args.customInstructions}` : '',
    `Return strict JSON matching this schema: ${schema}`,
  ]
    .filter(Boolean)
    .join('\n');

  const completion = await createChatCompletion(
    args.chat,
    {
      temperature: 0.2,
      jsonResponse: true,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: ['Patient history context:', patientHistory, '', 'Consultation transcript:', transcriptText].join('\n'),
        },
      ],
    },
    { errorLabel: 'Clinical note generation' }
  );

  const content = completion.content;
  if (!content?.trim()) {
    throw new Error('The AI returned an empty clinical note.');
  }

  const parsed = extractFirstJsonObject(content);
  const soap = (parsed.soap && typeof parsed.soap === 'object' ? parsed.soap : {}) as Record<string, unknown>;

  const notePayload = {
    recording_id: recording.id,
    appointment_id: recording.appointment_id,
    doctor_id: recording.doctor_id,
    patient_id: recording.patient_id,
    chief_complaint: asString(parsed.chief_complaint),
    soap_subjective: asString(soap.subjective),
    soap_objective: asString(soap.objective),
    soap_assessment: asString(soap.assessment),
    soap_plan: asString(soap.plan),
    symptoms: asStringArray(parsed.symptoms),
    medications: Array.isArray(parsed.medications) ? parsed.medications : [],
    diagnoses: Array.isArray(parsed.diagnoses) ? parsed.diagnoses : [],
    follow_up: Array.isArray(parsed.follow_up) ? parsed.follow_up : [],
    education_points: asStringArray(parsed.education_points),
    output_language: outputLanguage,
    model_used: completion.modelUsed,
    prompt_template: args.promptTemplate,
    custom_instructions: args.customInstructions,
    generated_at: new Date().toISOString(),
  };

  // Regeneration supersedes any prior active note for this recording.
  await args.adminClient
    .from('ai_clinical_notes')
    .update({ is_deleted: true, deleted_at: new Date().toISOString() })
    .eq('recording_id', recording.id)
    .eq('is_deleted', false);

  const { data: note, error: noteError } = await args.adminClient
    .from('ai_clinical_notes')
    .insert(notePayload)
    .select('*')
    .single();

  if (noteError) {
    throw noteError;
  }

  await args.adminClient
    .from('consultation_recordings')
    .update({
      status: 'ready',
      metadata: mergeRecordingMetadata(recording.metadata, { [NOTE_GENERATION_BLOCK_KEY]: null }),
    })
    .eq('id', recording.id);

  await logAudit(args.adminClient, {
    recordingId: recording.id as string,
    appointmentId: recording.appointment_id as string,
    actorId: args.actorId,
    action: 'note_generated',
    metadata: { promptTemplate: args.promptTemplate, outputLanguage },
  });

  return { note };
}

/**
 * The content filter stopped the note before anything was written: the transcript and any earlier note
 * are untouched. The recording leaves `processing` so it is not stuck, and the block is kept on it.
 */
async function recordBlockedNoteGeneration(args: {
  adminClient: SupabaseClientLike;
  recording: Record<string, unknown>;
  actorId: string;
  promptTemplate: string;
  outputLanguage: string;
  ip: string | null;
}) {
  const recording = args.recording;
  await args.adminClient
    .from('consultation_recordings')
    .update({
      ...(recording.status === 'processing' ? { status: 'ready' } : {}),
      metadata: mergeRecordingMetadata(recording.metadata, {
        [NOTE_GENERATION_BLOCK_KEY]: { reason: AI_CONTENT_FILTERED_CODE, blockedAt: new Date().toISOString() },
      }),
    })
    .eq('id', recording.id);

  await logAudit(args.adminClient, {
    recordingId: recording.id as string,
    appointmentId: recording.appointment_id as string,
    actorId: args.actorId,
    action: 'note_generation_blocked',
    metadata: { reason: AI_CONTENT_FILTERED_CODE, promptTemplate: args.promptTemplate, outputLanguage: args.outputLanguage },
    ip: args.ip,
  });
}

async function runSuggestions(args: {
  chat: ChatModelConfig;
  adminClient: SupabaseClientLike;
  recording: Record<string, unknown>;
}) {
  const { data: transcript } = await args.adminClient
    .from('consultation_transcripts')
    .select('full_text')
    .eq('recording_id', args.recording.id)
    .maybeSingle();

  const transcriptText = asString(transcript?.full_text);
  if (!transcriptText) {
    return { suggestions: [] };
  }

  const schema =
    '{"suggestions":[{"kind":"lab_order|medication|allergy|referral|follow_up","label":"string","detail":"string|null","value":{}}]}';

  const completion = await createChatCompletion(
    args.chat,
    {
      temperature: 0.1,
      jsonResponse: true,
      messages: [
        {
          role: 'system',
          content: [
            'You scan consultation transcripts for actionable clinical items a doctor may want to add to the chart.',
            'Return only items explicitly supported by the transcript.',
            'kind must be one of: lab_order (a test the doctor may order), medication (a drug + dose mentioned), allergy (a stated allergy), referral (a suggested specialist), follow_up (a next step).',
            'For medication, set value to {"name","dosage","frequency"}. For lab_order, set value to {"test_name"}. For allergy, set value to {"allergen","reaction"}.',
            `Return strict JSON matching: ${schema}`,
          ].join('\n'),
        },
        { role: 'user', content: ['Consultation transcript:', transcriptText].join('\n') },
      ],
    },
    { errorLabel: 'Smart suggestion extraction' }
  );

  const content = completion.content;
  if (!content?.trim()) {
    return { suggestions: [] };
  }

  const parsed = extractFirstJsonObject(content);
  const suggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions : [];
  return { suggestions };
}


async function runLiveChunkTranscription(args: {
  speech: SpeechConfig;
  file: File;
  speaker: TranscriptSpeaker;
}) {
  const modelUsed = liveSpeechModelLabel(args.speech);
  if (args.speech.provider === 'azure') {
    const result = await transcribeShortAudio(args.speech, args.file);
    return { text: result.text, language: result.language, speaker: args.speaker, modelUsed };
  }

  const transcript = await transcribeWithWhisper(
    args.speech,
    args.file,
    args.file.name || 'chunk.webm',
    'Live chunk transcription'
  );
  return { text: transcript.text, language: transcript.language, speaker: args.speaker, modelUsed };
}

async function runLiveCues(args: {
  chat: ChatModelConfig;
  adminClient: SupabaseClientLike;
  recording: Record<string, unknown>;
  transcript: string;
}) {
  const transcriptText = asString(args.transcript);
  if (!transcriptText) {
    return { cues: [] };
  }

  const patientHistory = await loadPatientHistoryContext(args.adminClient, args.recording.patient_id as string);
  const schema = '{"cues":[{"kind":"question|red_flag|reminder","text":"string"}]}';

  const completion = await createChatCompletion(
    args.chat,
    {
      temperature: 0.2,
      // Polled every 18 s during a live consultation, so keep reasoning minimal.
      reasoningEffort: 'low',
      jsonResponse: true,
      messages: [
        {
          role: 'system',
          content: [
            'You are a real-time clinical copilot listening to a live doctor-patient consultation.',
            'Using the running transcript and the patient history, surface a few concise, high-value cues for the doctor.',
            'kind must be one of: question (a useful follow-up question to ask now), red_flag (a safety concern to consider), reminder (a relevant fact from the patient history).',
            'Only use information supported by the transcript or the provided patient history. Do not invent facts. Do not give definitive diagnoses.',
            'Return at most 5 cues, shortest first. If nothing is useful yet, return an empty array.',
            `Return strict JSON matching: ${schema}`,
          ].join('\n'),
        },
        {
          role: 'user',
          content: ['Patient history context:', patientHistory, '', 'Live transcript so far:', transcriptText].join('\n'),
        },
      ],
    },
    { errorLabel: 'Live cue generation' }
  );

  const content = completion.content;
  if (!content?.trim()) {
    return { cues: [] };
  }
  const parsed = extractFirstJsonObject(content);
  const cues = Array.isArray(parsed.cues) ? parsed.cues : [];
  return { cues };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  let task: TaskType | null = null;
  let recordingIdForLog: string | null = null;
  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const readEnv = (name: string) => Deno.env.get(name);
    const chat = readChatModelConfig(readEnv);
    const speech = readSpeechConfig(readEnv);

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey) {
      return json({ error: 'Supabase Edge Function environment is not configured correctly.' }, 500);
    }
    if (!chat || !speech) {
      return json(
        {
          error:
            'The AI provider is not configured for consultation-scribe. Set the Azure OpenAI and Azure Speech secrets, or OPENAI_API_KEY.',
        },
        500
      );
    }

    const authHeader = request.headers.get('Authorization') ?? '';
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) {
      return json({ error: authError?.message ?? 'Authentication required.' }, 401);
    }
    const doctorId = authData.user.id;
    const ip = request.headers.get('x-forwarded-for');

    // No audio or transcript goes to AI processing unless the patient's consent was recorded
    // for this exact recording.
    const refuseWithoutConsent = async (recording: Record<string, unknown>, task: string) => {
      if (await recordingHasConsent(adminClient, recording as ScribeConsentRecording)) return null;
      await logAudit(adminClient, {
        recordingId: recording.id as string,
        appointmentId: recording.appointment_id as string,
        actorId: doctorId,
        action: 'consent_missing',
        metadata: { task },
        ip,
      });
      return json({ error: SCRIBE_CONSENT_REQUIRED_MESSAGE, code: SCRIBE_CONSENT_REQUIRED_CODE }, 403);
    };

    const contentType = request.headers.get('content-type') ?? '';

    // Live audio chunks arrive as multipart/form-data so we can stream raw bytes
    // straight to the speech service without a storage round-trip.
    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const recordingId = form.get('recordingId');
      const audio = form.get('audio');
      const sourceChannel = form.get('sourceChannel');
      const speakerChannelMap = parseSpeakerChannelMap(form.get('speakerChannelMap'));
      if (typeof recordingId !== 'string') {
        return json({ error: 'recordingId is required.' }, 400);
      }
      const recording = await loadRecordingForDoctor(adminClient, recordingId, doctorId);
      if (!recording) {
        return json({ error: 'Recording not found or you are not the treating doctor.' }, 403);
      }
      const liveRefusal = await refuseWithoutConsent(recording, 'live_transcribe_chunk');
      if (liveRefusal) return liveRefusal;
      if (!(audio instanceof File)) {
        return json({ error: 'audio chunk is required.' }, 400);
      }
      const speaker =
        speakerChannelMap &&
        (sourceChannel === 'left' || sourceChannel === 'right')
          ? speakerChannelMap[sourceChannel]
          : 'unknown';
      if (speech.provider === 'azure' && !isWavAudio(new Uint8Array(await audio.slice(0, 12).arrayBuffer()))) {
        return json({ error: 'Live transcription with Azure Speech needs 16 kHz mono WAV audio chunks.' }, 415);
      }
      const result = await runLiveChunkTranscription({ speech, file: audio, speaker });
      return json(result);
    }

    const body = (await request.json()) as RequestBody;
    if (!body.recordingId) {
      return json({ error: 'recordingId is required.' }, 400);
    }

    const recording = await loadRecordingForDoctor(adminClient, body.recordingId, doctorId);
    if (!recording) {
      return json({ error: 'Recording not found or you are not the treating doctor.' }, 403);
    }
    task = body.task ?? null;
    recordingIdForLog = recording.id as string;
    const refusal = await refuseWithoutConsent(recording, String(body.task ?? ''));
    if (refusal) return refusal;

    const speakerChannelMap = normalizeSpeakerChannelMap(body.speakerChannelMap);
    const channelAudioPaths = normalizeChannelAudioPaths(body.channelAudioPaths);
    const speakerReferencePaths = normalizeSpeakerReferencePaths(body.speakerReferencePaths);
    const audioChannelCount = typeof body.audioChannelCount === 'number' ? body.audioChannelCount : null;
    const scribeInputMode =
      normalizeScribeInputMode(body.scribeInputMode) ??
      (hasCompleteChannelAudioPaths(channelAudioPaths) ? 'stereo_separated' : 'voice_context');
    const channelSplitApplied = scribeInputMode === 'stereo_separated' && hasCompleteChannelAudioPaths(channelAudioPaths);

    if (body.task === 'live_cues') {
      const result = await runLiveCues({
        chat,
        adminClient,
        recording,
        transcript: typeof body.transcript === 'string' ? body.transcript : '',
      });
      return json(result);
    }

    if (body.task === 'transcribe') {
      await adminClient
        .from('consultation_recordings')
        .update({ status: 'processing' })
        .eq('id', recording.id);
      const result = await runTranscription({
        speech,
        chat,
        adminClient,
        recording,
        speakerChannelMap,
        channelAudioPaths,
        speakerReferencePaths,
        scribeInputMode,
        publicStorageUrl: Deno.env.get('SUPABASE_PUBLIC_URL') ?? null,
      });
      if (result.status === 'processing') {
        return json(result, 202);
      }
      await logAudit(adminClient, {
        recordingId: recording.id as string,
        appointmentId: recording.appointment_id as string,
        actorId: doctorId,
        action: 'transcribed',
        metadata: {
          language: result.languageDetected,
          durationSeconds: result.durationSeconds,
          speakerChannelMap,
          audioChannelCount,
          channelSplitApplied,
          scribeInputMode,
          stereoSeparated: scribeInputMode === 'stereo_separated',
          speakerReferencePaths,
          speakerReferencesAttached: hasCompleteSpeakerReferencePaths(speakerReferencePaths),
          sourceAssignments: {
            doctor: 'TX1',
            patient: 'TX2',
          },
        },
        ip,
      });
      return json(result);
    }

    if (body.task === 'generate_note') {
      const promptTemplate = typeof body.promptTemplate === 'string' ? body.promptTemplate : 'general';
      const outputLanguage = typeof body.outputLanguage === 'string' ? body.outputLanguage : 'en';
      try {
        const result = await runNoteGeneration({
          chat,
          adminClient,
          recording,
          promptTemplate,
          outputLanguage,
          customInstructions: typeof body.customInstructions === 'string' ? body.customInstructions : null,
          transcriptOverride: typeof body.transcriptOverride === 'string' ? body.transcriptOverride : null,
          actorId: doctorId,
        });
        return json(result);
      } catch (error) {
        if (!isContentFilteredError(error)) throw error;
        console.warn(contentFilteredLogLine('consultation-scribe', 'generate_note', { recordingId: recordingIdForLog }));
        await recordBlockedNoteGeneration({ adminClient, recording, actorId: doctorId, promptTemplate, outputLanguage, ip });
        return json(contentFilteredBody({ task: 'generate_note' }), AI_CONTENT_FILTERED_STATUS);
      }
    }

    if (body.task === 'suggestions') {
      const result = await runSuggestions({ chat, adminClient, recording });
      return json(result);
    }

    return json({ error: 'Unsupported consultation-scribe task.' }, 400);
  } catch (error) {
    if (isContentFilteredError(error)) {
      console.warn(contentFilteredLogLine('consultation-scribe', task ?? 'unknown', { recordingId: recordingIdForLog }));
      return json(contentFilteredBody({ task }), AI_CONTENT_FILTERED_STATUS);
    }
    const message = error instanceof Error ? error.message : 'Unknown consultation-scribe failure.';
    return json({ error: message }, 500);
  }
});

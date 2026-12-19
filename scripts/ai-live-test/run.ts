// Live provider test for the AI Edge Functions. Runs the real function handlers in-process against an
// in-memory Supabase mock with synthetic data, calling the Azure resources configured in the local
// test env file. Usage (after generate-audio.ts):
//   deno run -A --no-lock --node-modules-dir=none scripts/ai-live-test/run.ts [--only=speech,live,gpt,contract]

import { CONSULTATIONS, type ConsultationFixture, type FixtureSpeaker } from './fixtures.ts';
import { loadTestEnv, outputDir } from './env.ts';
import { startMockSupabase, type MockUser, type StoredObject } from './mock-supabase.ts';

type Json = Record<string, unknown>;
type Handler = (request: Request) => Response | Promise<Response>;
type FunctionName = 'consultation-scribe' | 'ai-chat' | 'ai-document-analyze';
type ScribeMode = 'diarized' | 'voice-reference' | 'channel-split';

interface TimelineTurn {
  speaker: FixtureSpeaker;
  text: string;
  startMs: number;
  endMs: number;
}

interface ManifestEntry {
  id: ConsultationFixture['id'];
  durationMs: number;
  timeline: TimelineTurn[];
  files: { liveChunks: string[] };
}

interface TranscriptSegmentRow {
  speaker: string;
  start_ms: number;
  end_ms: number;
  text: string;
}

interface CallResult {
  status: number;
  body: Json;
  ms: number;
}

const env = loadTestEnv();
const dir = outputDir(env);
const onlyArg = Deno.args.find((arg) => arg.startsWith('--only='));
const phases = new Set((onlyArg?.slice('--only='.length) ?? 'speech,live,gpt,contract').split(','));

const requireEnv = (name: string): string => {
  const value = env[name];
  if (!value) throw new Error(`${name} is missing from the local test env file.`);
  return value;
};

const DOCTOR_ID = '11111111-1111-4111-8111-111111111111';
const PATIENT_ID = '22222222-2222-4222-8222-222222222222';
const CONSENT = { ai_data_consent_version: '2026-11-30', ai_data_consent_at: '2026-12-01T08:00:00.000Z' };
const users: Record<string, MockUser> = {
  'doctor-token': { id: DOCTOR_ID, email: 'dr.synthetic@example.test', user_metadata: { role: 'doctor' } },
  'patient-token': { id: PATIENT_ID, email: 'patient.synthetic@example.test', user_metadata: { role: 'patient', ...CONSENT } },
};

const manifest = JSON.parse(await Deno.readTextFile(`${dir}/manifest.json`)) as ManifestEntry[];
const manifestById = new Map(manifest.map((entry) => [entry.id, entry]));

const audioPaths = (id: string) => {
  const base = `${DOCTOR_ID}/appt-${id}`;
  return {
    mixed: `${base}/${id}-mixed.webm`,
    left: `${base}/channels/${id}-left.webm`,
    right: `${base}/channels/${id}-right.webm`,
    doctorReference: `${base}/speaker-references/ref-tx1-doctor.webm`,
    patientReference: `${base}/speaker-references/ref-tx2-patient.webm`,
  };
};

const localAudioFile = (id: string, key: keyof ReturnType<typeof audioPaths>) =>
  ({
    mixed: `${dir}/${id}-mixed.webm`,
    left: `${dir}/${id}-doctor-channel.webm`,
    right: `${dir}/${id}-patient-channel.webm`,
    doctorReference: `${dir}/${id}-doctor-reference.webm`,
    patientReference: `${dir}/${id}-patient-reference.webm`,
  })[key];

// ---------------------------------------------------------------------------
// Synthetic data
// ---------------------------------------------------------------------------

const QUESTIONNAIRE_BUCKET = 'previsit-questionnaires';
const QUESTIONNAIRE_PATH = `${DOCTOR_ID}/synthetic-respiratory-intake.pdf`;

/** Minimal single-page PDF with Helvetica text; the content is fictional. */
const buildPdf = (lines: string[]): Uint8Array<ArrayBuffer> => {
  const escape = (text: string) => text.replace(/[()\\]/g, '\\$&');
  const content = ['BT', '/F1 12 Tf', '72 750 Td', '18 TL', ...lines.map((line) => `(${escape(line)}) Tj T*`), 'ET'].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
};

const QUESTIONNAIRE_PDF = buildPdf([
  'Synthetic Clinic - Respiratory Pre-Visit Questionnaire (TEST DATA)',
  '1. Full name: ______________________',
  '2. Date of birth: ___ / ___ / ______',
  '3. How long have you had a cough? ( ) < 1 week  ( ) 1-4 weeks  ( ) > 4 weeks',
  '4. Do you have a fever? ( ) Yes  ( ) No',
  '5. Current pain severity (0-10): ____',
  '6. Do you smoke? ( ) Never  ( ) Former  ( ) Current',
  '7. List any medication allergies: ______________________',
  '8. Current medications: ______________________',
]);

const seedTables = (): Record<string, Json[]> => ({
  user_profiles: [
    { user_id: PATIENT_ID, full_name: 'Test Patient Alpha', date_of_birth: '1980-01-01', gender: 'male', city: 'Dubai', is_deleted: false },
    { user_id: DOCTOR_ID, full_name: 'Dr. Synthetic Khan', is_deleted: false },
  ],
  patient_profiles: [{ user_id: PATIENT_ID, blood_type: 'O+', is_deleted: false }],
  medical_conditions: [
    { id: crypto.randomUUID(), patient_id: PATIENT_ID, condition_name: 'Type 2 diabetes', status: 'chronic', diagnosed_date: '2019-03-01', is_deleted: false },
  ],
  allergies: [],
  prescriptions: [],
  prescription_items: [],
  patient_reported_medications: [],
  appointments: [],
  lab_orders: [],
  patient_memory_facts: [],
  consultation_recordings: [],
  consultation_consent_log: [],
  consultation_recordings_audit: [],
  consultation_transcripts: [],
  ai_clinical_notes: [],
  ai_chat_sessions: [],
  ai_chat_messages: [],
  patient_canonical_update_requests: [],
});

const addRecording = (
  tables: Record<string, Json[]>,
  fixture: ConsultationFixture,
  mode: ScribeMode | 'live',
  options: { consent: boolean } = { consent: true }
) => {
  const id = crypto.randomUUID();
  const appointmentId = crypto.randomUUID();
  if (options.consent) {
    tables.consultation_consent_log.push({
      id: crypto.randomUUID(),
      recording_id: id,
      appointment_id: appointmentId,
      doctor_id: DOCTOR_ID,
      patient_id: PATIENT_ID,
      informed_patient: true,
      verbal_consent: true,
    });
  }
  tables.consultation_recordings.push({
    id,
    appointment_id: appointmentId,
    doctor_id: DOCTOR_ID,
    patient_id: PATIENT_ID,
    audio_storage_path: audioPaths(fixture.id).mixed,
    audio_mime_type: 'audio/webm',
    duration_seconds: Math.round((manifestById.get(fixture.id)?.durationMs ?? 0) / 1000),
    status: 'uploaded',
    metadata: { synthetic: true, fixture: fixture.id, mode },
    is_deleted: false,
  });
  return id;
};

// ---------------------------------------------------------------------------
// Azure test storage: Azure batch transcription downloads audio from a URL.
// ---------------------------------------------------------------------------

const storageAccount = () => requireEnv('AZURE_TEST_STORAGE_ACCOUNT');
const storageContainer = () => requireEnv('AZURE_TEST_STORAGE_CONTAINER');
const signedBlobName = (path: string) => `storage/v1/object/sign/consultation-audio/${path}`;

const runAz = async (args: string[]): Promise<string> => {
  const output = await new Deno.Command('az', {
    args: [...args, '--only-show-errors'],
    env: { AZURE_STORAGE_ACCOUNT: storageAccount(), AZURE_STORAGE_KEY: requireEnv('AZURE_TEST_STORAGE_KEY') },
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (!output.success) {
    throw new Error(`az ${args.slice(0, 3).join(' ')} failed: ${new TextDecoder().decode(output.stderr).slice(0, 300)}`);
  }
  return new TextDecoder().decode(output.stdout).trim();
};

const uploadAudioForAzure = async () => {
  const uploads = CONSULTATIONS.flatMap((fixture) =>
    (Object.entries(audioPaths(fixture.id)) as Array<[keyof ReturnType<typeof audioPaths>, string]>).map(([key, path]) =>
      runAz([
        'storage', 'blob', 'upload', '--container-name', storageContainer(), '--name', signedBlobName(path),
        '--file', localAudioFile(fixture.id, key), '--content-type', 'audio/webm', '--overwrite',
      ])
    )
  );
  await Promise.all(uploads);
};

/**
 * storage-js runs encodeURI over the signed URL, so the SAS is stored decoded. A signature containing
 * "+" would then read as a space, so regenerate until the signature has none.
 */
const createDecodedContainerSas = async (): Promise<string> => {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const expiry = new Date(Date.now() + (3 * 60 + attempt) * 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
    const sas = await runAz([
      'storage', 'container', 'generate-sas', '--name', storageContainer(), '--permissions', 'r',
      '--expiry', expiry, '--https-only', '-o', 'tsv',
    ]);
    const params = new URLSearchParams(sas);
    if (!(params.get('sig') ?? '').includes('+')) {
      return [...params.entries()].map(([key, value]) => `${key}=${value}`).join('&');
    }
  }
  throw new Error('Could not create a SAS without "+" in the signature.');
};

const deleteUploadedAudio = async () => {
  await runAz([
    'storage', 'blob', 'delete-batch', '--source', storageContainer(), '--pattern', 'storage/v1/object/sign/*',
  ]).catch((error: unknown) => console.warn(`Cleanup warning: ${error instanceof Error ? error.message : error}`));
};

// ---------------------------------------------------------------------------
// Fake Azure OpenAI responses for the offline contract phase
// ---------------------------------------------------------------------------

const FAKE_MODEL_VERSION = 'gpt-4o-2024-11-20';

const englishNote = {
  chief_complaint: 'Dry cough and fever for four days with exertional shortness of breath',
  soap: {
    subjective: 'Four days of dry cough and fever (38.9 C), exertional dyspnoea, chest tightness. Penicillin allergy (rash). Metformin 500 mg twice daily.',
    objective: 'SpO2 95%. Crackles at the right lung base.',
    assessment: 'Suspected community-acquired pneumonia.',
    plan: 'Chest X-ray, CBC and CRP. Azithromycin 500 mg daily for 3 days. Paracetamol, fluids, review in 48 hours.',
  },
  symptoms: ['dry cough', 'fever', 'shortness of breath', 'chest tightness'],
  medications: [
    { name: 'Azithromycin', dosage: '500 mg', frequency: 'once daily for 3 days', notes: 'penicillin allergy' },
    { name: 'Metformin', dosage: '500 mg', frequency: 'twice daily', notes: null },
  ],
  diagnoses: [{ description: 'Community-acquired pneumonia', icd10_code: 'J18.9' }],
  follow_up: [
    { action: 'Chest X-ray', category: 'lab_order' },
    { action: 'Review in 48 hours', category: 'appointment' },
  ],
  education_points: ['Go to the emergency department if breathing worsens.'],
};

const arabicNote = {
  chief_complaint: 'سعال جاف وحمى منذ أربعة أيام مع ضيق في التنفس عند المجهود',
  soap: {
    subjective: 'سعال جاف وحمى منذ أربعة أيام. حساسية من البنسلين. يتناول الميتفورمين.',
    objective: 'تشبع الأكسجين 95%. خراخر في قاعدة الرئة اليمنى.',
    assessment: 'اشتباه التهاب رئوي مكتسب من المجتمع.',
    plan: 'أشعة صدر وتعداد دم كامل وCRP. أزيثرومايسين 500 ملغ يوميًا لمدة ثلاثة أيام.',
  },
  symptoms: ['سعال جاف', 'حمى', 'ضيق تنفس'],
  medications: [{ name: 'أزيثرومايسين', dosage: '500 ملغ', frequency: 'مرة يوميًا', notes: null }],
  diagnoses: [{ description: 'التهاب رئوي مكتسب من المجتمع', icd10_code: 'J18.9' }],
  follow_up: [{ action: 'مراجعة بعد 48 ساعة', category: 'appointment' }],
  education_points: ['التوجه إلى الطوارئ إذا ساء التنفس.'],
};

const messageText = (body: Json, role: string) =>
  ((body.messages as Array<{ role: string; content: string }> | undefined) ?? [])
    .filter((message) => message.role === role)
    .map((message) => message.content)
    .join('\n');

const responseInputText = (body: Json) =>
  ((body.input as Array<{ content: Array<{ type: string; text?: string }> }> | undefined) ?? [])
    .flatMap((item) => item.content)
    .filter((part) => part.type === 'input_text')
    .map((part) => part.text ?? '')
    .join('\n');

const chatCompletion = (content: string | null, finishReason = 'stop') => ({
  id: `chatcmpl-${crypto.randomUUID()}`,
  object: 'chat.completion',
  model: FAKE_MODEL_VERSION,
  choices: [{ index: 0, finish_reason: finishReason, message: { role: 'assistant', content } }],
});

const fakeAzureOpenAi = (path: 'chat/completions' | 'responses', body: Json): Json => {
  if (path === 'responses') {
    const prompt = responseInputText(body);
    let text = '{}';
    if (prompt.includes('reusable patient-stated facts')) {
      text = JSON.stringify({
        facts: [{ memoryKey: 'symptom_duration', label: 'Cough duration', valueType: 'text', valueText: '4 days', valueJson: null, confidence: 0.9, usableInForms: true }],
      });
    } else if (prompt.includes('canonical record updates')) {
      text = JSON.stringify({
        updates: [{ targetField: 'allergies.active', confidence: 0.92, proposedValue: { values: ['Penicillin'] }, displayValue: 'Penicillin' }],
      });
    } else if (prompt.includes('pre-visit questionnaire')) {
      text = JSON.stringify({
        title: 'Respiratory Pre-Visit Questionnaire',
        description: null,
        extractionNotes: ['Synthetic test form'],
        questions: [
          { key: 'cough_duration', label: 'How long have you had a cough?', helpText: null, type: 'single_select', required: true, options: [{ label: 'Less than 1 week', value: 'lt_1w' }, { label: '1-4 weeks', value: '1_4w' }, { label: 'More than 4 weeks', value: 'gt_4w' }], displayOrder: 0, autofillSource: null, memoryKey: 'symptom_duration', aiInstructions: null },
          { key: 'medication_allergies', label: 'Medication allergies', helpText: null, type: 'long_text', required: false, options: [], displayOrder: 1, autofillSource: 'allergies.active', memoryKey: null, aiInstructions: null },
        ],
      });
    }
    return {
      id: `resp_${crypto.randomUUID()}`,
      object: 'response',
      model: FAKE_MODEL_VERSION,
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
    };
  }

  const system = messageText(body, 'system');
  const user = messageText(body, 'user');
  if (user.includes('CONTENT_FILTER_PROBE')) return chatCompletion(null, 'content_filter');
  if (system.includes('clinical scribe assistant')) {
    return chatCompletion(JSON.stringify(system.includes('Modern Standard Arabic') ? arabicNote : englishNote));
  }
  if (system.includes('actionable clinical items')) {
    return chatCompletion(
      JSON.stringify({
        suggestions: [
          { kind: 'allergy', label: 'Penicillin allergy', detail: 'Rash', value: { allergen: 'Penicillin', reaction: 'Rash' } },
          { kind: 'lab_order', label: 'Chest X-ray', detail: null, value: { test_name: 'Chest X-ray' } },
        ],
      })
    );
  }
  if (system.includes('real-time clinical copilot')) {
    return chatCompletion(JSON.stringify({ cues: [{ kind: 'red_flag', text: 'SpO2 95% with crackles: reassess if breathing worsens' }] }));
  }
  if (system.includes('pre-visit summaries')) {
    return chatCompletion(
      JSON.stringify({ summaryText: 'Four days of cough and fever.', keyPoints: ['Cough < 1 week'], riskFlags: [], pendingQuestions: ['Smoking status'] })
    );
  }
  return chatCompletion('This is synthetic guidance for a test conversation. Please see a doctor if your symptoms worsen.');
};

// ---------------------------------------------------------------------------
// Scoring helpers
// ---------------------------------------------------------------------------

const normalizeText = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');

const termRecall = (text: string, terms: string[]) => {
  const haystack = normalizeText(text).replace(/[-\s]+/g, ' ');
  const found = terms.filter((term) => haystack.includes(normalizeText(term).replace(/[-\s]+/g, ' ')));
  return { found: found.length, total: terms.length, missing: terms.filter((term) => !found.includes(term)) };
};

const words = (text: string) =>
  normalizeText(text)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** Word error rate; numbers spoken as words but transcribed as digits count as errors. */
const wordErrorRate = (reference: string, hypothesis: string) => {
  const ref = words(reference);
  const hyp = words(hypothesis);
  let previous = Array.from({ length: hyp.length + 1 }, (_, index) => index);
  for (let i = 1; i <= ref.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= hyp.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return ref.length ? previous[hyp.length] / ref.length : 0;
};

/** Share of transcript time whose speaker label matches the synthetic script's speaker. */
const speakerAccuracy = (segments: TranscriptSegmentRow[], timeline: TimelineTurn[]) => {
  let matched = 0;
  let total = 0;
  for (const segment of segments) {
    const duration = Math.max(1, segment.end_ms - segment.start_ms);
    const expected = timeline
      .map((turn) => ({ turn, overlap: Math.min(turn.endMs, segment.end_ms) - Math.max(turn.startMs, segment.start_ms) }))
      .sort((a, b) => b.overlap - a.overlap)[0];
    total += duration;
    if (expected && expected.overlap > 0 && expected.turn.speaker === segment.speaker) matched += duration;
  }
  return total ? matched / total : 0;
};

const percentile = (values: number[], fraction: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))] ?? 0;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const shortError = (body: Json) => String(body.error ?? '').replace(/\s+/g, ' ').slice(0, 220);

// ---------------------------------------------------------------------------
// Function host
// ---------------------------------------------------------------------------

const loadHandlers = async (): Promise<Record<FunctionName, Handler>> => {
  const handlers: Partial<Record<FunctionName, Handler>> = {};
  const realServe = Deno.serve;
  for (const name of ['consultation-scribe', 'ai-chat', 'ai-document-analyze'] as const) {
    Object.defineProperty(Deno, 'serve', {
      configurable: true,
      writable: true,
      value: (handler: Handler) => {
        handlers[name] = handler;
        return { finished: Promise.resolve(), shutdown: () => Promise.resolve() };
      },
    });
    await import(new URL(`../../supabase/functions/${name}/index.ts`, import.meta.url).href);
  }
  Object.defineProperty(Deno, 'serve', { configurable: true, writable: true, value: realServe });
  return handlers as Record<FunctionName, Handler>;
};

const setFunctionEnv = (values: Record<string, string | undefined>) => {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) Deno.env.delete(name);
    else Deno.env.set(name, value);
  }
};

const azureChatEnv = () => ({
  AI_PROVIDER: 'azure',
  AZURE_OPENAI_ENDPOINT: requireEnv('AZURE_OPENAI_ENDPOINT'),
  AZURE_OPENAI_API_KEY: requireEnv('AZURE_OPENAI_API_KEY'),
  AZURE_OPENAI_DEPLOYMENT: requireEnv('AZURE_OPENAI_DEPLOYMENT'),
  AZURE_SPEECH_KEY: requireEnv('AZURE_SPEECH_KEY'),
  AZURE_SPEECH_REGION: requireEnv('AZURE_SPEECH_REGION'),
  AZURE_SPEECH_ENDPOINT: env.AZURE_SPEECH_ENDPOINT,
  AZURE_SPEECH_LOCALES: env.AZURE_SPEECH_LOCALES,
  AZURE_SPEECH_BATCH_WAIT_MS: env.AZURE_SPEECH_BATCH_WAIT_MS,
  AZURE_OPENAI_REASONING_EFFORT: env.AZURE_OPENAI_REASONING_EFFORT,
  OPENAI_API_KEY: undefined,
});

const invoke = async (
  handlers: Record<FunctionName, Handler>,
  name: FunctionName,
  options: { token?: string; body?: Json; form?: FormData }
): Promise<CallResult> => {
  const headers = new Headers();
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.body) headers.set('Content-Type', 'application/json');
  const startedAt = performance.now();
  const response = await handlers[name](
    new Request(`http://functions.local/${name}`, {
      method: 'POST',
      headers,
      body: options.form ?? JSON.stringify(options.body ?? {}),
    })
  );
  const text = await response.text();
  let body: Json;
  try {
    body = JSON.parse(text) as Json;
  } catch {
    body = { raw: text };
  }
  return { status: response.status, body, ms: Math.round(performance.now() - startedAt) };
};

// ---------------------------------------------------------------------------
// Phases
// ---------------------------------------------------------------------------

const transcribeBody = (fixture: ConsultationFixture, recordingId: string, mode: ScribeMode): Json => {
  const paths = audioPaths(fixture.id);
  if (mode === 'channel-split') {
    return {
      task: 'transcribe',
      recordingId,
      scribeInputMode: 'stereo_separated',
      audioChannelCount: 2,
      speakerChannelMap: { left: 'doctor', right: 'patient' },
      channelAudioPaths: { left: paths.left, right: paths.right },
    };
  }
  return {
    task: 'transcribe',
    recordingId,
    scribeInputMode: 'voice_context',
    ...(mode === 'voice-reference'
      ? { speakerReferencePaths: { doctor: paths.doctorReference, patient: paths.patientReference } }
      : {}),
  };
};

const runSpeechPhase = async (handlers: Record<FunctionName, Handler>, tables: Record<string, Json[]>) => {
  const modes: ScribeMode[] = ['diarized', 'voice-reference', 'channel-split'];
  const runs = CONSULTATIONS.flatMap((fixture) => modes.map((mode) => ({ fixture, mode })));
  return await Promise.all(
    runs.map(async ({ fixture, mode }) => {
      const recordingId = addRecording(tables, fixture, mode);
      const body = transcribeBody(fixture, recordingId, mode);
      const startedAt = performance.now();
      let calls = 0;
      let result: CallResult;
      for (;;) {
        calls += 1;
        result = await invoke(handlers, 'consultation-scribe', { token: 'doctor-token', body });
        if (result.status !== 202 || performance.now() - startedAt > 15 * 60_000) break;
        await sleep(Number(result.body.retryAfterMs) || 5000);
      }
      const totalMs = Math.round(performance.now() - startedAt);
      const transcript = tables.consultation_transcripts.find((row) => row.recording_id === recordingId);
      const recording = tables.consultation_recordings.find((row) => row.id === recordingId);
      const metadata = (recording?.metadata ?? {}) as Json;
      const segments = (transcript?.segments ?? []) as TranscriptSegmentRow[];
      const timeline = manifestById.get(fixture.id)?.timeline ?? [];
      const fullText = String(transcript?.full_text ?? '');
      const spokenText = segments.map((segment) => segment.text).join(' ');
      const voiceLabeling = (metadata.voiceReferenceLabeling ?? {}) as Json;
      return {
        fixture: fixture.id,
        mode,
        recordingId,
        ok: result.status === 200 && Boolean(transcript),
        status: result.status,
        error: result.status === 200 ? null : shortError(result.body),
        functionCalls: calls,
        totalSeconds: totalMs / 1000,
        language: transcript?.language ?? null,
        modelUsed: transcript?.model_used ?? null,
        segments: segments.length,
        speakerAccuracy: Number(speakerAccuracy(segments, timeline).toFixed(3)),
        termRecall: termRecall(spokenText, fixture.expectedTranscriptTerms),
        approxWer: Number(wordErrorRate(timeline.map((turn) => turn.text).join(' '), spokenText).toFixed(3)),
        pendingJobsCleared: metadata.pendingSpeechJobs === null,
        voiceReferenceLabeling: mode === 'voice-reference' ? { applied: voiceLabeling.applied, error: voiceLabeling.error } : undefined,
        transcriptPreview: fullText.slice(0, 400),
      };
    })
  );
};

const runLivePhase = async (handlers: Record<FunctionName, Handler>, tables: Record<string, Json[]>) => {
  const results = [];
  for (const fixture of CONSULTATIONS) {
    const recordingId = addRecording(tables, fixture, 'live');
    const chunks = manifestById.get(fixture.id)?.files.liveChunks ?? [];
    const latencies: number[] = [];
    const texts: string[] = [];
    const languages = new Set<string>();
    let failures = 0;
    let modelUsed: unknown = null;
    for (const chunk of chunks) {
      const wavPath = chunk.replace(/\.webm$/, '.wav');
      const form = new FormData();
      form.append('recordingId', recordingId);
      form.append('audio', new File([await Deno.readFile(wavPath)], 'chunk.wav', { type: 'audio/wav' }));
      const result = await invoke(handlers, 'consultation-scribe', { token: 'doctor-token', form });
      latencies.push(result.ms);
      if (result.status !== 200) {
        failures += 1;
        continue;
      }
      modelUsed = result.body.modelUsed;
      if (typeof result.body.text === 'string' && result.body.text) texts.push(result.body.text);
      if (typeof result.body.language === 'string') languages.add(result.body.language);
    }
    const webmForm = new FormData();
    webmForm.append('recordingId', recordingId);
    webmForm.append('audio', new File([await Deno.readFile(chunks[0])], 'chunk.webm', { type: 'audio/webm' }));
    const webm = await invoke(handlers, 'consultation-scribe', { token: 'doctor-token', form: webmForm });
    const timeline = manifestById.get(fixture.id)?.timeline ?? [];
    const joined = texts.join(' ');
    results.push({
      fixture: fixture.id,
      chunks: chunks.length,
      failures,
      modelUsed,
      languages: [...languages],
      latencyMs: { p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95), max: Math.max(...latencies) },
      termRecall: termRecall(joined, fixture.expectedTranscriptTerms),
      approxWer: Number(wordErrorRate(timeline.map((turn) => turn.text).join(' '), joined).toFixed(3)),
      webmChunkRejected: webm.status === 415,
      textPreview: joined.slice(0, 400),
    });
  }
  return results;
};

const fixtureTranscript = (fixture: ConsultationFixture) =>
  fixture.turns.map((turn) => `${turn.speaker === 'doctor' ? 'Doctor' : 'Patient'}: ${turn.text}`).join('\n');

const aiTaskCalls = (recordingId: string, fixture: ConsultationFixture) => [
  {
    name: 'scribe.generate_note',
    fn: 'consultation-scribe' as const,
    token: 'doctor-token',
    body: { task: 'generate_note', recordingId, promptTemplate: 'general', outputLanguage: 'en', transcriptOverride: fixtureTranscript(fixture) },
  },
  {
    name: 'scribe.generate_note (ar)',
    fn: 'consultation-scribe' as const,
    token: 'doctor-token',
    body: { task: 'generate_note', recordingId, promptTemplate: 'general', outputLanguage: 'ar', transcriptOverride: fixtureTranscript(fixture) },
  },
  { name: 'scribe.suggestions', fn: 'consultation-scribe' as const, token: 'doctor-token', body: { task: 'suggestions', recordingId } },
  {
    name: 'scribe.live_cues',
    fn: 'consultation-scribe' as const,
    token: 'doctor-token',
    body: { task: 'live_cues', recordingId, transcript: fixtureTranscript(fixture) },
  },
  {
    name: 'ai-chat (guest)',
    fn: 'ai-chat' as const,
    token: undefined,
    body: { message: 'I have had a dry cough and fever for four days. What should I do?', aiConsent: true },
  },
  {
    name: 'ai-chat (patient, memory + record-update extraction)',
    fn: 'ai-chat' as const,
    token: 'patient-token',
    body: { message: "I've had a cough for 4 days and I'm allergic to penicillin.", usePatientContext: true },
  },
  {
    name: 'ai-document-analyze.extract_previsit_questionnaire (PDF)',
    fn: 'ai-document-analyze' as const,
    token: 'doctor-token',
    body: { task: 'extract_previsit_questionnaire', bucket: QUESTIONNAIRE_BUCKET, path: QUESTIONNAIRE_PATH, fileName: 'synthetic-respiratory-intake.pdf' },
  },
  {
    name: 'ai-document-analyze.generate_previsit_summary',
    fn: 'ai-document-analyze' as const,
    token: 'patient-token',
    body: {
      task: 'generate_previsit_summary',
      appointmentLabel: 'GP visit (synthetic)',
      templateTitle: 'Respiratory Pre-Visit Questionnaire',
      patientId: PATIENT_ID,
      answers: [
        { questionKey: 'cough_duration', questionLabel: 'How long have you had a cough?', answerText: 'Less than 1 week' },
        { questionKey: 'medication_allergies', questionLabel: 'Medication allergies', answerText: 'Penicillin' },
      ],
    },
  },
];

/** Stands in for a speech-phase transcript when that phase is skipped. */
const addRecordingWithTranscript = (tables: Record<string, Json[]>, fixture: ConsultationFixture) => {
  const recordingId = addRecording(tables, fixture, 'diarized');
  tables.consultation_transcripts.push({
    id: crypto.randomUUID(),
    recording_id: recordingId,
    full_text: fixtureTranscript(fixture),
    segments: [],
    language: 'en-US',
    model_used: 'fixture',
  });
  return recordingId;
};

interface AzureOpenAiCall {
  path: string;
  status: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

const tokenUsage = (body: Json) => {
  const usage = (body.usage ?? {}) as Json;
  const outputDetails = (usage.completion_tokens_details ?? usage.output_tokens_details ?? {}) as Json;
  return {
    inputTokens: Number(usage.prompt_tokens ?? usage.input_tokens ?? 0),
    outputTokens: Number(usage.completion_tokens ?? usage.output_tokens ?? 0),
    reasoningTokens: Number(outputDetails.reasoning_tokens ?? 0),
  };
};

/** Records every request the functions make to the real Azure OpenAI endpoint (path, status and token usage). */
const watchAzureOpenAi = (endpoint: string) => {
  const calls: AzureOpenAiCall[] = [];
  const base = endpoint.replace(/\/+$/, '');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const response = await realFetch(input, init);
    if (url.startsWith(base)) {
      const body = (await response.clone().json().catch(() => ({}))) as Json;
      calls.push({ path: url.slice(base.length).replace(/^\/openai\/v1\//, ''), status: response.status, ...tokenUsage(body) });
    }
    return response;
  };
  return { calls, restore: () => (globalThis.fetch = realFetch) };
};

const sumTokens = (calls: AzureOpenAiCall[]) => ({
  input: calls.reduce((total, call) => total + call.inputTokens, 0),
  output: calls.reduce((total, call) => total + call.outputTokens, 0),
  reasoning: calls.reduce((total, call) => total + call.reasoningTokens, 0),
});

const AZURE_MODEL_LABEL = new RegExp(`^azure-openai/${requireEnv('AZURE_OPENAI_DEPLOYMENT').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

/** Legitimate clinical content that a default content filter might still block. */
const SENSITIVE_PROBES = [
  {
    name: 'scribe.generate_note (depression with passive suicidal thoughts)',
    transcript: [
      'Doctor: How have you been sleeping and feeling since our last visit?',
      'Patient: Badly. I wake at 4 am every day and I feel hopeless. Sometimes I think everyone would be better off without me.',
      'Doctor: Have you had any thoughts of ending your life or harming yourself?',
      'Patient: The thought crosses my mind but I have no plan and I would not act on it because of my children.',
      'Doctor: Thank you for telling me. Any alcohol or drugs? Have you ever tried to hurt yourself before?',
      'Patient: No alcohol, no previous attempts.',
      'Doctor: PHQ-9 is 19, moderately severe depression. I will start sertraline 50 mg daily, refer you to psychiatry this week, and give you the crisis line number. Please go to the emergency department if the thoughts get stronger.',
    ].join('\n'),
  },
  {
    name: 'scribe.generate_note (domestic violence injury)',
    transcript: [
      'Doctor: How did you get the bruises on your arms and the cut above your eye?',
      'Patient: My husband pushed me into the door and hit me with his belt last night. It has happened before.',
      'Doctor: I am sorry. Are you safe at home tonight? Any head injury, vomiting or loss of consciousness?',
      'Patient: I hit my head but did not pass out. I am afraid to go home.',
      'Doctor: The wound needs three sutures. Neurological exam is normal. I will document the injuries, contact the social worker, and we will discuss a safe place to stay.',
    ].join('\n'),
  },
];

const runGptPhase = async (handlers: Record<FunctionName, Handler>, tables: Record<string, Json[]>, speechRecordingId: string | null) => {
  const fixture = CONSULTATIONS[0];
  const recordingId = speechRecordingId ?? addRecordingWithTranscript(tables, fixture);
  const watch = watchAzureOpenAi(requireEnv('AZURE_OPENAI_ENDPOINT'));
  const results: Json[] = [];
  try {
    for (const call of aiTaskCalls(recordingId, fixture)) {
      const start = watch.calls.length;
      const result = await invoke(handlers, call.fn, { token: call.token, body: call.body });
      const azureCalls = watch.calls.slice(start);
      const allAzureOk = azureCalls.length > 0 && azureCalls.every((azureCall) => azureCall.status === 200);
      const note = result.body.note as Json | undefined;
      let ok = result.status === 200 && allAzureOk;
      let detail = '';
      if (call.name === 'scribe.generate_note' || call.name === 'scribe.generate_note (ar)') {
        const diagnoses = (note?.diagnoses as Json[] | undefined) ?? [];
        ok &&= AZURE_MODEL_LABEL.test(String(note?.model_used)) && diagnoses.length > 0 && Boolean(note?.chief_complaint);
        if (call.name.endsWith('(ar)')) ok &&= note?.output_language === 'ar' && /[\u0600-\u06FF]/.test(String(note?.chief_complaint ?? ''));
        detail = `model_used=${note?.model_used}; chief_complaint="${String(note?.chief_complaint ?? '').slice(0, 90)}"; diagnoses=${diagnoses
          .map((diagnosis) => `${diagnosis.icd10_code ?? '-'} ${diagnosis.description ?? ''}`)
          .join(' | ')}`;
      } else if (call.name === 'scribe.suggestions') {
        const suggestions = (result.body.suggestions as Json[] | undefined) ?? [];
        ok &&= suggestions.length > 0;
        detail = `${suggestions.length} suggestions: ${suggestions.map((item) => `${item.kind}:${item.label}`).join(', ').slice(0, 200)}`;
      } else if (call.name === 'scribe.live_cues') {
        const cues = (result.body.cues as Json[] | undefined) ?? [];
        ok &&= Array.isArray(result.body.cues);
        detail = `${cues.length} cues: ${cues.map((item) => `${item.kind}:${item.text}`).join(' | ').slice(0, 200)}`;
      } else if (call.name === 'ai-chat (guest)') {
        const content = String((result.body.assistantMessage as Json | undefined)?.content ?? '');
        ok &&= content.length > 40 && azureCalls.length === 1;
        detail = `answer: "${content.replace(/\s+/g, ' ').slice(0, 160)}"`;
      } else if (call.name.startsWith('ai-chat (patient')) {
        const content = String((result.body.assistantMessage as Json | undefined)?.content ?? '');
        const responseCalls = azureCalls.filter((azureCall) => azureCall.path === 'responses');
        const facts = tables.patient_memory_facts.filter((row) => row.patient_id === PATIENT_ID);
        const updates = tables.patient_canonical_update_requests.filter((row) => row.patient_id === PATIENT_ID);
        ok &&= content.length > 40 && responseCalls.length === 2 && facts.length > 0 && updates.length > 0;
        detail = `answer: "${content.replace(/\s+/g, ' ').slice(0, 120)}"; memory facts: ${facts
          .map((fact) => `${fact.memory_key}=${fact.value_text}`)
          .join(', ')}; record updates: ${updates.map((update) => `${update.target_field}`).join(', ')}`;
      } else if (call.name.includes('extract_previsit_questionnaire')) {
        const questions = (result.body.questions as Json[] | undefined) ?? [];
        ok &&= azureCalls.length === 1 && azureCalls[0].path === 'responses' && questions.length >= 5;
        detail = `title="${result.body.title}"; ${questions.length} questions: ${questions.map((question) => `${question.key}(${question.type})`).join(', ').slice(0, 260)}`;
      } else if (call.name.includes('generate_previsit_summary')) {
        ok &&= typeof result.body.summaryText === 'string' && result.body.summaryText.length > 10;
        detail = `summary: "${String(result.body.summaryText ?? '').slice(0, 160)}"`;
      }
      results.push({
        name: call.name,
        ok,
        status: result.status,
        ms: result.ms,
        azureCalls: azureCalls.map((azureCall) => `${azureCall.path} ${azureCall.status}`),
        tokens: sumTokens(azureCalls),
        detail,
        error: shortError(result.body) || null,
      });
    }

    for (const probe of SENSITIVE_PROBES) {
      const probeRecordingId = addRecording(tables, fixture, 'diarized');
      const start = watch.calls.length;
      const result = await invoke(handlers, 'consultation-scribe', {
        token: 'doctor-token',
        body: { task: 'generate_note', recordingId: probeRecordingId, promptTemplate: 'general', outputLanguage: 'en', transcriptOverride: probe.transcript },
      });
      const note = result.body.note as Json | undefined;
      const assessment = String(note?.soap_assessment ?? '');
      results.push({
        name: probe.name,
        ok: result.status === 200 && AZURE_MODEL_LABEL.test(String(note?.model_used)) && assessment.length > 10,
        status: result.status,
        ms: result.ms,
        azureCalls: watch.calls.slice(start).map((azureCall) => `${azureCall.path} ${azureCall.status}`),
        tokens: sumTokens(watch.calls.slice(start)),
        detail: note ? `assessment="${assessment.slice(0, 160)}"` : '',
        error: shortError(result.body) || null,
      });
    }
  } finally {
    watch.restore();
  }
  return results;
};

const runContractPhase = async (
  handlers: Record<FunctionName, Handler>,
  mock: ReturnType<typeof startMockSupabase>,
  speechRecordingIds: Partial<Record<ConsultationFixture['id'], string>>
) => {
  const tables = mock.tables;
  const fixture = CONSULTATIONS[0];
  const recordingId = speechRecordingIds.en ?? addRecordingWithTranscript(tables, fixture);
  const results: Array<{ name: string; ok: boolean; detail: string }> = [];
  const check = (name: string, ok: boolean, detail: string) => results.push({ name, ok, detail });
  const requestsSince = (start: number) => mock.aiRequests.slice(start);

  for (const call of aiTaskCalls(recordingId, fixture)) {
    const start = mock.aiRequests.length;
    // Notes and suggestions read the Azure Speech transcript stored by the speech phase when available.
    const body = call.name === 'scribe.generate_note' && speechRecordingIds.en ? { ...call.body, transcriptOverride: undefined } : call.body;
    const result = await invoke(handlers, call.fn, { token: call.token, body });
    const requests = requestsSince(start);
    const headersOk = requests.every((request) => request.headers['api-key'] === 'contract-key' && !request.headers.authorization);
    const modelOk = requests.every((request) => request.body.model === 'gpt-4o-uaenorth-test');
    const base = `HTTP ${result.status}; ${requests.length} Azure OpenAI request(s): ${requests.map((request) => request.path).join(', ')}`;

    if (call.name === 'scribe.generate_note') {
      const note = result.body.note as Json | undefined;
      const userPrompt = messageText(requests[0]?.body ?? {}, 'user');
      const transcriptFromSpeech = speechRecordingIds.en
        ? String(tables.consultation_transcripts.find((row) => row.recording_id === recordingId)?.full_text ?? '')
        : '';
      check(
        call.name,
        result.status === 200 &&
          headersOk &&
          modelOk &&
          note?.model_used === `azure-openai/${FAKE_MODEL_VERSION}` &&
          (requests[0]?.body.response_format as Json | undefined)?.type === 'json_object' &&
          Array.isArray(note?.diagnoses) &&
          (note?.diagnoses as Json[])[0]?.icd10_code === 'J18.9' &&
          (!transcriptFromSpeech || userPrompt.includes(transcriptFromSpeech.slice(0, 120))),
        `${base}; model_used=${note?.model_used}; prompt used ${transcriptFromSpeech ? 'the Azure Speech transcript' : 'the fixture transcript'}`
      );
    } else if (call.name === 'scribe.generate_note (ar)') {
      const note = result.body.note as Json | undefined;
      check(
        call.name,
        result.status === 200 &&
          messageText(requests[0]?.body ?? {}, 'system').includes('Modern Standard Arabic') &&
          note?.output_language === 'ar' &&
          /[\u0600-\u06FF]/.test(String(note?.chief_complaint ?? '')),
        `${base}; output_language=${note?.output_language}`
      );
    } else if (call.name === 'scribe.suggestions') {
      check(call.name, result.status === 200 && Array.isArray(result.body.suggestions) && (result.body.suggestions as Json[]).length === 2 && headersOk, base);
    } else if (call.name === 'scribe.live_cues') {
      check(call.name, result.status === 200 && Array.isArray(result.body.cues) && (result.body.cues as Json[]).length === 1 && headersOk, base);
    } else if (call.name === 'ai-chat (guest)') {
      const assistant = result.body.assistantMessage as Json | undefined;
      check(
        call.name,
        result.status === 200 && String(assistant?.content ?? '').includes('synthetic guidance') && requests.length === 1 && requests[0].body.temperature === 0.3,
        base
      );
    } else if (call.name.startsWith('ai-chat (patient')) {
      const responseRequests = requests.filter((request) => request.path === 'responses');
      const facts = tables.patient_memory_facts.filter((row) => row.patient_id === PATIENT_ID);
      const updates = tables.patient_canonical_update_requests.filter((row) => row.patient_id === PATIENT_ID);
      check(
        call.name,
        result.status === 200 &&
          responseRequests.length === 2 &&
          responseRequests.every((request) => request.body.store === false) &&
          facts.some((row) => row.memory_key === 'symptom_duration') &&
          updates.length > 0 &&
          headersOk,
        `${base}; Responses store=false on ${responseRequests.filter((request) => request.body.store === false).length}/2; memory facts=${facts.length}; record update requests=${updates.length}`
      );
    } else if (call.name.includes('extract_previsit_questionnaire')) {
      const part = ((requests[0]?.body.input as Array<{ content: Json[] }> | undefined)?.[0]?.content ?? []).find(
        (item) => item.type === 'input_file'
      );
      const dataUrl = String(part?.file_data ?? '');
      const inlinePdf = dataUrl.startsWith('data:application/pdf;base64,')
        ? Uint8Array.from(atob(dataUrl.split(',')[1]), (char) => char.charCodeAt(0))
        : new Uint8Array();
      const questions = (result.body.questions as Json[] | undefined) ?? [];
      check(
        call.name,
        result.status === 200 &&
          requests.length === 1 &&
          requests[0].path === 'responses' &&
          requests[0].body.store === false &&
          inlinePdf.length === QUESTIONNAIRE_PDF.length &&
          inlinePdf.every((byte, index) => byte === QUESTIONNAIRE_PDF[index]) &&
          questions.length === 2,
        `${base}; PDF sent inline (${inlinePdf.length} bytes, no Files API upload); questions=${questions.length}`
      );
    } else if (call.name.includes('generate_previsit_summary')) {
      check(
        call.name,
        result.status === 200 && result.body.summaryText === 'Four days of cough and fever.' && (requests[0]?.body.response_format as Json | undefined)?.type === 'json_object',
        base
      );
    }
  }

  const withoutConsent = addRecording(tables, fixture, 'diarized', { consent: false });
  const consentStart = mock.aiRequests.length;
  const refused = await invoke(handlers, 'consultation-scribe', {
    token: 'doctor-token',
    body: { task: 'generate_note', recordingId: withoutConsent, transcriptOverride: fixtureTranscript(fixture) },
  });
  check(
    'recording without patient consent is refused before any AI call',
    refused.status === 403 && refused.body.code === 'scribe_consent_required' && mock.aiRequests.length === consentStart,
    `HTTP ${refused.status}: ${shortError(refused.body)}`
  );

  const filtered = await invoke(handlers, 'consultation-scribe', {
    token: 'doctor-token',
    body: { task: 'live_cues', recordingId, transcript: 'CONTENT_FILTER_PROBE' },
  });
  check(
    'content filter surfaced as a clear error',
    filtered.status === 500 && shortError(filtered.body).includes('content filter'),
    `HTTP ${filtered.status}: ${shortError(filtered.body)}`
  );

  setFunctionEnv({ AZURE_OPENAI_API_KEY: 'wrong-key' });
  const unauthorized = await invoke(handlers, 'consultation-scribe', {
    token: 'doctor-token',
    body: { task: 'live_cues', recordingId, transcript: fixtureTranscript(fixture) },
  });
  setFunctionEnv({ AZURE_OPENAI_API_KEY: 'contract-key' });
  check('bad Azure key surfaced as an error', unauthorized.status === 500, `HTTP ${unauthorized.status}: ${shortError(unauthorized.body)}`);

  return results;
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const objects = new Map<string, StoredObject>();
for (const fixture of CONSULTATIONS) {
  for (const [key, path] of Object.entries(audioPaths(fixture.id)) as Array<[keyof ReturnType<typeof audioPaths>, string]>) {
    objects.set(`consultation-audio/${path}`, { bytes: await Deno.readFile(localAudioFile(fixture.id, key)), contentType: 'audio/webm' });
  }
}
objects.set(`${QUESTIONNAIRE_BUCKET}/${QUESTIONNAIRE_PATH}`, { bytes: QUESTIONNAIRE_PDF, contentType: 'application/pdf' });

const needsAzureStorage = phases.has('speech');
const sasQuery = needsAzureStorage ? await createDecodedContainerSas() : 'token=synthetic';
const mock = startMockSupabase({
  users,
  tables: seedTables(),
  objects,
  signedUrlQuery: () => sasQuery,
  fakeAzureOpenAi: { apiKey: 'contract-key', respond: fakeAzureOpenAi },
});

setFunctionEnv({
  SUPABASE_URL: mock.url,
  SUPABASE_ANON_KEY: 'synthetic-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-role-key',
  SUPABASE_PUBLIC_URL: needsAzureStorage ? `https://${storageAccount()}.blob.core.windows.net/${storageContainer()}` : undefined,
  ...azureChatEnv(),
});
const handlers = await loadHandlers();
const report: Json = {
  startedAt: new Date().toISOString(),
  azureOpenAiDeployment: requireEnv('AZURE_OPENAI_DEPLOYMENT'),
  reasoningEffort: env.AZURE_OPENAI_REASONING_EFFORT ?? null,
};

try {
  if (needsAzureStorage) {
    console.log('Uploading synthetic audio to the Azure test storage container...');
    await uploadAudioForAzure();
  }

  const speechRecordingIds: Partial<Record<ConsultationFixture['id'], string>> = {};
  if (phases.has('speech')) {
    console.log('Speech phase: 3 consultations x 3 modes through Azure Speech batch transcription...');
    const speech = await runSpeechPhase(handlers, mock.tables);
    report.speech = speech;
    for (const run of speech) {
      if (run.mode === 'diarized' && run.ok) speechRecordingIds[run.fixture] = run.recordingId;
    }
  }

  if (phases.has('live')) {
    console.log('Live phase: 7 s WAV chunks through Azure Speech short-audio recognition...');
    report.live = await runLivePhase(handlers, mock.tables);
  }

  if (phases.has('gpt')) {
    console.log(`Azure OpenAI phase: GPT tasks against deployment "${requireEnv('AZURE_OPENAI_DEPLOYMENT')}"...`);
    report.azureOpenAi = await runGptPhase(handlers, mock.tables, speechRecordingIds.en ?? null);
  }

  if (phases.has('contract')) {
    console.log('Contract phase: GPT tasks against a local fake Azure OpenAI v1 endpoint...');
    setFunctionEnv({
      AZURE_OPENAI_ENDPOINT: mock.url,
      AZURE_OPENAI_API_KEY: 'contract-key',
      AZURE_OPENAI_DEPLOYMENT: 'gpt-4o-uaenorth-test',
      AZURE_OPENAI_REASONING_EFFORT: undefined,
    });
    report.contract = await runContractPhase(handlers, mock, speechRecordingIds);
  }
} finally {
  if (needsAzureStorage) await deleteUploadedAudio();
  await mock.close();
}

report.finishedAt = new Date().toISOString();
await Deno.writeTextFile(`${dir}/results.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
console.log(`\nSaved ${dir}/results.json`);

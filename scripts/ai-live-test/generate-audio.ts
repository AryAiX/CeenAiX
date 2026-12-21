// Generates synthetic consultation audio with Azure AI Speech text-to-speech.
//
//   deno run -A scripts/ai-live-test/generate-audio.ts
//
// Reads AZURE_SPEECH_KEY and AZURE_SPEECH_REGION (from the environment or the file named by
// CEENAIX_AI_TEST_ENV, default ~/.ceenaix-azure-ai-test.env). Writes WebM/Opus files, as the
// browser recorder produces, to CEENAIX_AI_TEST_DIR (default /tmp/ceenaix-ai-live).
import { CONSULTATIONS, type ConsultationFixture, type FixtureSpeaker } from './fixtures.ts';
import { loadTestEnv, outputDir } from './env.ts';

const SAMPLE_RATE = 16000;
const TURN_GAP_MS = 600;
const CROSSTALK_GAIN = 0.06;
const LIVE_CHUNK_MS = 7000;

const env = loadTestEnv();
const speechKey = env.AZURE_SPEECH_KEY;
const speechRegion = env.AZURE_SPEECH_REGION ?? 'uaenorth';
if (!speechKey) {
  throw new Error('AZURE_SPEECH_KEY is required to synthesize the fixtures.');
}

const synthesize = async (voice: { name: string; lang: string }, ssmlBody: string): Promise<Int16Array> => {
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.lang}"><voice name="${voice.name}">${ssmlBody}</voice></speak>`;
  const response = await fetch(`https://${speechRegion}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': speechKey,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'raw-16khz-16bit-mono-pcm',
      'User-Agent': 'ceenaix-ai-live-test',
    },
    body: ssml,
  });
  if (!response.ok) {
    throw new Error(`TTS failed for ${voice.name}: ${response.status} ${await response.text()}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
};

const msToSamples = (ms: number) => Math.round((ms / 1000) * SAMPLE_RATE);

const wavBytes = (pcm: Int16Array): Uint8Array => {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const write = (offset: number, text: string) => [...text].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  const out = new Uint8Array(44 + pcm.byteLength);
  out.set(new Uint8Array(header), 0);
  out.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), 44);
  return out;
};

const encodeWebm = async (pcm: Int16Array, path: string) => {
  const wavPath = path.replace(/\.webm$/, '.wav');
  await Deno.writeFile(wavPath, wavBytes(pcm));
  const result = await new Deno.Command('ffmpeg', {
    args: ['-hide_banner', '-loglevel', 'error', '-y', '-i', wavPath, '-c:a', 'libopus', '-b:a', '32k', path],
  }).output();
  if (!result.success) {
    throw new Error(`ffmpeg failed for ${path}: ${new TextDecoder().decode(result.stderr)}`);
  }
};

const buildFixture = async (fixture: ConsultationFixture, dir: string) => {
  const turnAudio: Int16Array[] = [];
  for (const turn of fixture.turns) {
    turnAudio.push(await synthesize(fixture.voices[turn.speaker], turn.ssml));
  }

  const timeline: Array<{ speaker: FixtureSpeaker; text: string; startMs: number; endMs: number }> = [];
  let cursor = msToSamples(400);
  fixture.turns.forEach((turn, index) => {
    const startMs = Math.round((cursor / SAMPLE_RATE) * 1000);
    cursor += turnAudio[index].length;
    timeline.push({ speaker: turn.speaker, text: turn.text, startMs, endMs: Math.round((cursor / SAMPLE_RATE) * 1000) });
    cursor += msToSamples(TURN_GAP_MS);
  });
  const total = cursor + msToSamples(400);

  const mixed = new Int16Array(total);
  const channels: Record<FixtureSpeaker, Float32Array> = { doctor: new Float32Array(total), patient: new Float32Array(total) };
  fixture.turns.forEach((turn, index) => {
    const offset = msToSamples(timeline[index].startMs);
    const other: FixtureSpeaker = turn.speaker === 'doctor' ? 'patient' : 'doctor';
    turnAudio[index].forEach((sample, i) => {
      mixed[offset + i] = sample;
      channels[turn.speaker][offset + i] += sample;
      channels[other][offset + i] += sample * CROSSTALK_GAIN;
    });
  });
  const toPcm = (samples: Float32Array) => Int16Array.from(samples, (value) => Math.max(-32768, Math.min(32767, Math.round(value))));

  const base = `${dir}/${fixture.id}`;
  await encodeWebm(mixed, `${base}-mixed.webm`);
  await encodeWebm(toPcm(channels.doctor), `${base}-doctor-channel.webm`);
  await encodeWebm(toPcm(channels.patient), `${base}-patient-channel.webm`);
  for (const speaker of ['doctor', 'patient'] as const) {
    await encodeWebm(await synthesize(fixture.voices[speaker], fixture.referenceSamples[speaker]), `${base}-${speaker}-reference.webm`);
  }

  const chunkSamples = msToSamples(LIVE_CHUNK_MS);
  const chunkFiles: string[] = [];
  for (let start = 0, index = 0; start < mixed.length; start += chunkSamples, index += 1) {
    const file = `${base}-live-${String(index).padStart(2, '0')}.webm`;
    await encodeWebm(mixed.slice(start, start + chunkSamples), file);
    chunkFiles.push(file);
  }

  return {
    id: fixture.id,
    durationMs: Math.round((total / SAMPLE_RATE) * 1000),
    timeline,
    files: {
      mixed: `${base}-mixed.webm`,
      doctorChannel: `${base}-doctor-channel.webm`,
      patientChannel: `${base}-patient-channel.webm`,
      doctorReference: `${base}-doctor-reference.webm`,
      patientReference: `${base}-patient-reference.webm`,
      liveChunks: chunkFiles,
    },
  };
};

const dir = outputDir(env);
await Deno.mkdir(dir, { recursive: true });
const manifest = [];
for (const fixture of CONSULTATIONS) {
  const entry = await buildFixture(fixture, dir);
  console.log(`${fixture.id}: ${(entry.durationMs / 1000).toFixed(1)}s, ${entry.files.liveChunks.length} live chunks`);
  manifest.push(entry);
}
await Deno.writeTextFile(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));
console.log(`Wrote ${dir}/manifest.json`);

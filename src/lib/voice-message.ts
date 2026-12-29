import { convertAudioBlobToWav } from './audio-wav';
import { supabase } from './supabase';

/** The server takes 60 seconds at most; the recording stops by itself a little earlier. */
export const VOICE_MESSAGE_MAX_SECONDS = 55;

/** QA-644 (B-M05): turns one short recording into text. The recording is sent once and not kept by CeenAiX. */
export async function voiceMessageToText(recording: Blob): Promise<string> {
  const audio = await convertAudioBlobToWav(recording);
  if (!audio) throw new Error('This browser could not read the recording.');
  const { data, error } = await supabase.functions.invoke('voice-to-text', { body: audio });
  if (error) throw error;
  const text = (data as { text?: unknown } | null)?.text;
  if (typeof text !== 'string') throw new Error('No text was returned.');
  return text.trim();
}

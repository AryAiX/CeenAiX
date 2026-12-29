// QA-644 (Q7, B-M05): voice message to text for the patient AI chat. The rules are in _shared/voice-message.ts.
import { createClient } from 'npm:@supabase/supabase-js@2.49.8';
import { readSpeechConfig } from '../_shared/speech-to-text.ts';
import { answerVoiceMessage, VOICE_MESSAGE_MAX_BYTES, type VoiceMessageAnswer } from '../_shared/voice-message.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const reply = ({ status, body }: VoiceMessageAnswer) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') {
    return reply({ status: 405, body: { error: 'Method not allowed.', code: 'method_not_allowed' } });
  }

  try {
    const userClient = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
      global: { headers: { Authorization: request.headers.get('Authorization') ?? '' } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data } = await userClient.auth.getUser();
    if (!data.user) {
      return reply(await answerVoiceMessage({ user: null, speech: null, audio: new Uint8Array() }));
    }
    // Too large: refused before the audio is read.
    if (Number(request.headers.get('content-length') ?? 0) > VOICE_MESSAGE_MAX_BYTES) {
      return reply({ status: 413, body: { error: 'The recording is too long.', code: 'too_long' } });
    }
    const answer = await answerVoiceMessage({
      user: data.user,
      speech: readSpeechConfig((name) => Deno.env.get(name)),
      audio: new Uint8Array(await request.arrayBuffer()),
    });
    if (answer.status >= 500) console.error('voice-to-text failed', answer.status);
    return reply(answer);
  } catch {
    console.error('voice-to-text failed', 500);
    return reply({ status: 500, body: { error: 'The recording could not be turned into text.', code: 'speech_failed' } });
  }
});

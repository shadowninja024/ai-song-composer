// Vercel Function: POST /api/generate
// Free route: ACE-Step 1.5 on the official Hugging Face ZeroGPU Space
// (ACE-Music/Ace-Step-v1.5) via its Gradio API. The caller's HF_TOKEN
// carries the free daily ZeroGPU quota (~5 min GPU/day on a free account).
// No song storage here: we call the Space, download the MP3, stream it to
// the browser, and keep nothing.
//
// Required Vercel environment variable:
//   HF_TOKEN  (Hugging Face access token, Read type)
// Optional:
//   HF_SPACE_URL  (default https://ace-music-ace-step-v1-5.hf.space)
//   HF_MODEL      (default acestep-v15-xl-turbo, or acestep-v15-turbo)

export const config = { maxDuration: 300 };

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function clean(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST.' });

  const token = process.env.HF_TOKEN;
  if (!token) {
    return json(res, 503, {
      error:
        'The Hugging Face token is not configured yet. Add HF_TOKEN in Vercel → Project → Settings → Environment Variables, then redeploy.'
    });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const prompt = clean(body.prompt, 2000);
  const style = clean(body.style, 2000);
  const lyrics = clean(body.lyrics, 5000);
  const language = clean(body.language, 10) || 'en';
  const instrumental = body.instrumental === true;
  const sampleMode = body.sampleMode === true || (!style && !lyrics && !!prompt);
  let duration = Number(body.duration);
  if (!Number.isFinite(duration) || duration <= 0) duration = 60;
  duration = Math.min(Math.max(Math.round(duration), 10), 180);

  const caption = style || prompt;
  if (!caption) return json(res, 400, { error: 'Describe your song, or add a style and lyrics.' });
  const vocalLanguage = instrumental ? 'unknown' : language;

  // Positional parameters for /generation_wrapper, per the Space's
  // /gradio_api/info (checked 2026-12-23). Defaults kept except the
  // fields our app controls. Batch size 1 to save daily GPU quota.
  const data = [
    process.env.HF_MODEL || 'acestep-v15-xl-turbo', // selected_model
    sampleMode ? 'simple' : 'custom',               // generation_mode
    sampleMode ? prompt : '',                       // simple_query_input
    vocalLanguage,                                  // simple_vocal_language
    sampleMode ? '' : caption,                      // Prompt (caption)
    instrumental ? '[Instrumental]' : lyrics,       // Lyrics
    0,                                              // BPM (auto)
    '',                                             // Key signature
    '',                                             // Time signature
    vocalLanguage,                                  // Vocal language
    8,                                              // DiT inference steps
    7.0,                                            // guidance
    true,                                           // random seed
    '-1',                                           // seed
    null,                                           // reference audio
    duration,                                       // audio duration (s)
    1,                                              // batch size
    null,                                           // source audio
    '',                                             // audio codes
    0,                                              // start
    -1,                                             // end
    'Fill the audio semantic mask based on the given conditions:',
    1.0,                                            // cover strength
    'text2music',                                   // task type
    false, 0, 1,                                    // advanced toggles
    3.0,                                            // shift
    'ode',                                          // inference method
    '',                                             // custom timesteps
    'mp3',                                          // audio format
    0.85,                                           // LM temperature
    true,                                           // thinking
    2.0,                                            // LM CFG scale
    0,                                              // LM top-k
    0.9,                                            // LM top-p
    'NO USER INPUT',                                // LM negative prompt
    true, true, true,                               // CoT toggles
    false,                                          // format caption off
    true,
    false,                                          // get scores
    false,                                          // get LRC
    0.5, 8, null, [], false
  ];

  const base = (process.env.HF_SPACE_URL || 'https://ace-music-ace-step-v1-5.hf.space').replace(/\/$/, '');
  const headers = { Authorization: `Bearer ${token}` };

  // Queue the generation on the Space.
  let queued;
  try {
    queued = await fetch(`${base}/gradio_api/call/generation_wrapper`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data })
    });
  } catch (err) {
    return json(res, 502, { error: `Could not reach the Hugging Face Space: ${err.message}` });
  }
  const queuedText = await queued.text();
  if (!queued.ok) {
    return json(res, queued.status, {
      error: `Hugging Face Space error (${queued.status}): ${queuedText.slice(0, 300)}`
    });
  }
  let eventId;
  try { eventId = JSON.parse(queuedText).event_id; } catch { /* handled below */ }
  if (!eventId) return json(res, 502, { error: 'Hugging Face Space did not return a job id. Please try again.' });

  // Stream the result (server-sent events) until complete/error.
  let result;
  try {
    result = await fetch(`${base}/gradio_api/call/generation_wrapper/${eventId}`, { headers });
  } catch (err) {
    return json(res, 502, { error: `Lost connection to the Hugging Face Space: ${err.message}` });
  }
  if (!result.ok) {
    const text = await result.text();
    return json(res, result.status, {
      error: `Hugging Face Space error (${result.status}): ${text.slice(0, 300)}`
    });
  }
  const sse = await result.text();
  let outputs = null;
  let failure = null;
  for (const block of sse.split(/\n\n+/)) {
    const event = /event:\s*(\w+)/.exec(block)?.[1];
    const dataLine = block.split('\n').find((l) => l.startsWith('data:'));
    if (!dataLine) continue;
    const payload = dataLine.slice(5).trim();
    if (event === 'complete') {
      try { outputs = JSON.parse(payload); } catch { /* ignore */ }
    } else if (event === 'error') {
      failure = payload;
    }
  }
  if (!outputs) {
    const msg = failure && failure !== 'null'
      ? failure.slice(0, 300)
      : 'Generation failed — your free daily Hugging Face GPU quota may be finished. It resets every 24 hours.';
    return json(res, 502, { error: msg });
  }

  // First audio output wins.
  const audio = (Array.isArray(outputs) ? outputs : []).find(
    (o) => o && typeof o === 'object' && (o.url || o.path)
  );
  if (!audio) return json(res, 502, { error: 'The Space finished without returning audio. Please try again.' });
  const audioUrl = audio.url || `${base}/gradio_api/file=${audio.path}`;

  let file;
  try {
    file = await fetch(audioUrl, { headers });
  } catch (err) {
    return json(res, 502, { error: `Could not download the finished song: ${err.message}` });
  }
  if (!file.ok) return json(res, 502, { error: `Could not download the finished song (${file.status}).` });

  const mp3 = Buffer.from(await file.arrayBuffer());
  res.statusCode = 200;
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Content-Length', String(mp3.length));
  res.setHeader('Cache-Control', 'no-store');
  const chunk = 64 * 1024;
  for (let i = 0; i < mp3.length; i += chunk) res.write(mp3.subarray(i, i + chunk));
  res.end();
}

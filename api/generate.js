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


async function callSpace(base, endpoint, data, headers) {
  const queued = await fetch(`${base}/gradio_api/call/${endpoint}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data })
  });
  const queuedText = await queued.text();
  if (!queued.ok) throw new Error(`${base} error (${queued.status}): ${queuedText.slice(0, 200)}`);
  let eventId;
  try { eventId = JSON.parse(queuedText).event_id; } catch { /* below */ }
  if (!eventId) throw new Error(`${base} did not return a job id`);
  const result = await fetch(`${base}/gradio_api/call/${endpoint}/${eventId}`, { headers });
  if (!result.ok) throw new Error(`${base} error (${result.status}): ${(await result.text()).slice(0, 200)}`);
  const sse = await result.text();
  let outputs = null, failure = null;
  for (const block of sse.split(/\n\n+/)) {
    const event = /event:\s*(\w+)/.exec(block)?.[1];
    const line = block.split('\n').find((l) => l.startsWith('data:'));
    if (!line) continue;
    const payload = line.slice(5).trim();
    if (event === 'complete') { try { outputs = JSON.parse(payload); } catch { /* ignore */ } }
    else if (event === 'error') failure = payload;
  }
  if (!outputs) throw new Error(failure && failure !== 'null' ? failure.slice(0, 300) : `${base} generation failed (quota?)`);
  const audio = (Array.isArray(outputs) ? outputs : []).find((o) => o && typeof o === 'object' && (o.url || o.path));
  if (!audio) throw new Error(`${base} finished without audio`);
  const audioUrl = audio.url || `${base}/gradio_api/file=${audio.path}`;
  const file = await fetch(audioUrl, { headers });
  if (!file.ok) throw new Error(`download failed (${file.status})`);
  return { buffer: Buffer.from(await file.arrayBuffer()), contentType: file.headers.get('content-type') || 'audio/mpeg' };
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
  const fbLang = ['en','zh','ja','ko','es','fr','de','it','pt','ru'].includes(vocalLanguage) ? vocalLanguage : 'unknown';
  const fbCaption = sampleMode ? prompt : caption;
  const fbLyrics = instrumental ? '[Instrumental]' : lyrics;
  // Primary: official Space (Hindi + simple-mode lyrics). Fallbacks:
  // two community ACE-Step Spaces verified working anonymously 2026-12-23.
  const attempts = [
    () => callSpace(base, 'generation_wrapper', data, headers),
    () => callSpace('https://johnblick187-tk-ace-step.hf.space', 'compose',
      [fbCaption, fbLyrics, instrumental, duration, 0, '', '', fbLang, 'xl-turbo', 8, 3, -1, true, 0.85, 2, 0.9], headers),
    () => callSpace('https://dlayy-ace-step-15-demo.hf.space', 'generate',
      [fbCaption, fbLyrics, instrumental, duration, 0, '', '', fbLang, true, 8, -1], headers)
  ];
  let lastError = null;
  for (const attempt of attempts) {
    try {
      const { buffer, contentType } = await attempt();
      res.statusCode = 200;
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Cache-Control', 'no-store');
      const chunk = 64 * 1024;
      for (let i = 0; i < buffer.length; i += chunk) res.write(buffer.subarray(i, i + chunk));
      res.end();
      return;
    } catch (err) { lastError = err; }
  }
  return json(res, 502, {
    error: `All free Hugging Face Spaces failed — daily GPU quota may be finished (resets every 24 hours). Last error: ${lastError?.message || 'unknown'}`
  });
}

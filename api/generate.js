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



const LANG_CODES = {
  english: 'en', hindi: 'hi', 'hinglish / urdu': 'ur', urdu: 'ur', punjabi: 'pa',
  bengali: 'bn', tamil: 'ta', telugu: 'te', spanish: 'es', arabic: 'ar',
  french: 'fr', portuguese: 'pt', korean: 'ko', japanese: 'ja'
};
function langCode(value) {
  const v = String(value || '').trim().toLowerCase();
  return LANG_CODES[v] || (/^[a-z]{2}$/.test(v) ? v : 'en');
}

// Layer a professional production description onto the user's caption:
// ACE-Step follows concrete sound/production tags far better than a
// bare genre sentence.
function enhanceCaption(caption, instrumental) {
  const c = caption.trim().replace(/\.+$/, '');
  const lower = c.toLowerCase();
  const extras = [];
  if (!/studio|polished|hi-fi|hifi|professional|mastered/.test(lower)) {
    extras.push(lower.includes('lo-fi') || lower.includes('lofi')
      ? 'warm analog production, clean balanced mix'
      : 'studio-polished production, wide stereo mix, rich detailed arrangement');
  }
  if (!instrumental && !/vocal|voice|singer|singing/.test(lower)) {
    extras.push('clear upfront lead vocal with natural human phrasing and emotional dynamics');
  } else if (!instrumental) {
    extras.push('clear upfront lead vocal, natural human phrasing, expressive dynamics');
  }
  if (!/build|chorus|drop|climax|verse/.test(lower)) {
    extras.push('starts intimate, builds into a powerful memorable chorus');
  }
  return extras.length ? `${c}, ${extras.join(', ')}` : c;
}

function inferBpm(caption) {
  const c = caption.toLowerCase();
  const m = c.match(/(\d{2,3})\s*bpm/);
  if (m) return Math.min(190, Math.max(50, Number(m[1])));
  if (/lo-?fi|chill|ballad|sad|slow|romantic|acoustic/.test(c)) return 76;
  if (/cinematic|epic|orchestral|trailer/.test(c)) return 90;
  if (/punjabi|bhangra/.test(c)) return 100;
  if (/rap|hip.?hop|trap/.test(c)) return 90;
  if (/edm|dance|house|techno|club/.test(c)) return 124;
  if (/rock|metal|punk/.test(c)) return 132;
  if (/pop|upbeat|happy|party/.test(c)) return 112;
  return 96;
}

// Give untagged lyrics a verse/chorus structure the model can follow.
function structureLyrics(lyrics) {
  const text = lyrics.trim();
  if (!text || /\[(verse|chorus|bridge|intro|hook)/i.test(text)) return text;
  const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  if (paras.length >= 2) {
    return paras.map((para, i) => `[${i === 1 ? 'Chorus' : 'Verse'}]\n${para}`).join('\n\n');
  }
  const lines = text.split('\n').map((x) => x.trim()).filter(Boolean);
  if (lines.length >= 6) {
    const half = Math.ceil(lines.length / 2);
    return `[Verse]\n${lines.slice(0, half).join('\n')}\n\n[Chorus]\n${lines.slice(half).join('\n')}`;
  }
  return `[Chorus]\n${text}`;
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


async function callColab(url, secret, payload) {
  const base = url.replace(/\/$/, '');
  const headers = { 'Content-Type': 'application/json', 'x-colab-secret': secret || '' };
  const start = await fetch(`${base}/generate`, { method: 'POST', headers, body: JSON.stringify(payload) });
  if (!start.ok) throw new Error(`Colab start failed (${start.status})`);
  const started = await start.json().catch(() => ({}));
  if (!started.job_id) throw new Error('Colab server is old version — rerun the last notebook cell');
  const deadline = Date.now() + 270000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    let st;
    try { st = await fetch(`${base}/job/${started.job_id}`, { headers }); }
    catch { continue; }
    if (st.status === 524 || st.status === 502 || st.status === 503) continue;
    if (!st.ok) throw new Error(`Colab job check failed (${st.status})`);
    const job = await st.json();
    if (job.status === 'error') throw new Error(`Colab generation error: ${job.error || 'unknown'}`);
    if (job.status === 'done') {
      let file = null;
      for (let i = 0; i < 6; i++) {
        try { file = await fetch(`${base}/result/${started.job_id}`, { headers }); } catch { file = null; }
        if (file && file.ok) break;
        await new Promise((r) => setTimeout(r, 5000));
      }
      if (!file || !file.ok) throw new Error(`Colab download failed (${file ? file.status : 'network'})`);
      return { buffer: Buffer.from(await file.arrayBuffer()), contentType: 'audio/wav', source: 'colab' };
    }
  }
  throw new Error('Colab generation timed out after 4.5 minutes');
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
  const language = langCode(clean(body.language, 30));
  const instrumental = body.instrumental === true;
  const sampleMode = body.sampleMode === true || (!style && !lyrics && !!prompt);
  let duration = Number(body.duration);
  if (!Number.isFinite(duration) || duration <= 0) duration = 60;
  duration = Math.min(Math.max(Math.round(duration), 10), 180);

  const caption = enhanceCaption(style || prompt, instrumental);
  const bpm = inferBpm(caption);
  const structuredLyrics = instrumental ? '[Instrumental]' : structureLyrics(lyrics);
  if (!caption) return json(res, 400, { error: 'Describe your song, or add a style and lyrics.' });
  const vocalLanguage = instrumental ? 'unknown' : language;

  // Positional parameters for /generation_wrapper, per the Space's
  // /gradio_api/info (checked 2026-12-23). Defaults kept except the
  // fields our app controls. Batch size 1 to save daily GPU quota.
  const data = [
    process.env.HF_MODEL || 'acestep-v15-xl-turbo', // selected_model
    sampleMode ? 'simple' : 'custom',               // generation_mode
    sampleMode ? caption : '',                      // simple_query_input
    vocalLanguage,                                  // simple_vocal_language
    sampleMode ? '' : caption,                      // Prompt (caption)
    structuredLyrics,                               // Lyrics
    bpm,                                            // BPM
    '',                                             // Key signature
    '4',                                            // Time signature
    vocalLanguage,                                  // Vocal language
    16,                                             // DiT inference steps (quality)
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
    0.7,                                            // LM temperature
    true,                                           // thinking
    1.5,                                            // LM CFG scale
    0,                                              // LM top-k
    0.85,                                           // LM top-p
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
  const fbCaption = caption;
  const fbLyrics = structuredLyrics || (sampleMode && !instrumental ? `[Chorus]\n${prompt}` : '');
  // Primary: official Space (Hindi + simple-mode lyrics). Fallbacks:
  // two community ACE-Step Spaces verified working anonymously 2026-12-23.
  const colabUrl = (clean(body.colabUrl, 500).match(/https:\/\/[a-z0-9.-]+\.(?:trycloudflare\.com|pinggy-free\.link|pinggy\.link|free\.pinggy\.net|serveo\.net|gradio\.live|loca\.lt)/) || [''])[0];
  const attempts = [];
  if (/^https:\/\/[a-z0-9.-]+\.(?:trycloudflare\.com|pinggy-free\.link|pinggy\.link|free\.pinggy\.net|serveo\.net|gradio\.live|loca\.lt)\/?$/.test(colabUrl)) {
    attempts.push(() => callColab(colabUrl, clean(body.colabSecret, 100), {
      caption, lyrics: fbLyrics, duration, bpm,
      language: vocalLanguage === 'unknown' ? 'en' : vocalLanguage
    }));
  }
  attempts.push(
    () => callSpace(base, 'generation_wrapper', data, headers).then((r) => ({ ...r, source: 'official' })),
    () => callSpace('https://johnblick187-tk-ace-step.hf.space', 'compose',
      [fbCaption, fbLyrics, instrumental, duration, bpm, '', '4', fbLang, 'xl-turbo', 16, 3, -1, true, 0.7, 1.5, 0.85], {}).then((r) => ({ ...r, source: 'community-1' })),
    () => callSpace('https://dlayy-ace-step-15-demo.hf.space', 'generate',
      [fbCaption, fbLyrics, instrumental, duration, bpm, '', '4', fbLang, true, 16, -1], {}).then((r) => ({ ...r, source: 'community-2' })),
    () => callSpace('https://johnblick187-tk-ace-step.hf.space', 'compose',
      [fbCaption, fbLyrics, instrumental, duration, bpm, '', '4', fbLang, 'xl-turbo', 16, 3, -1, true, 0.7, 1.5, 0.85], headers).then((r) => ({ ...r, source: 'community-1' }))
  );
  const errors = [];
  for (const attempt of attempts) {
    try {
      const { buffer, contentType, source } = await attempt();
      res.statusCode = 200;
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Song-Source', source || 'unknown');
      const chunk = 64 * 1024;
      for (let i = 0; i < buffer.length; i += chunk) res.write(buffer.subarray(i, i + chunk));
      res.end();
      return;
    } catch (err) { errors.push(err.message || String(err)); }
  }
  return json(res, 502, {
    error: `Generation failed on every backend. ${errors.join(' | ')}`
  });
}

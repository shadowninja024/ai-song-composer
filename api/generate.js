// Vercel Function: POST /api/generate
// Calls ACE-Step 1.5 (acemusic.ai cloud API) and streams the MP3 back.
// No song storage: audio passes through memory only, nothing is written to disk.
//
// Required Vercel environment variable:
//   ACE_MUSIC_API_KEY  (free key from https://acemusic.ai/playground/api-key)
// Optional:
//   ACE_MUSIC_API_URL  (default https://api.acemusic.ai)
//   ACE_MUSIC_MODEL    (default acemusic/acestep-v1.5-turbo)

export const config = { maxDuration: 300 };

const MAX_TEXT = 4000;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function clean(value, max = MAX_TEXT) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST.' });

  const apiKey = process.env.ACE_MUSIC_API_KEY;
  if (!apiKey) {
    return json(res, 503, {
      error:
        'The ACE-Step API key is not configured yet. Add ACE_MUSIC_API_KEY in Vercel → Project → Settings → Environment Variables, then redeploy.'
    });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const prompt = clean(body.prompt);
  const style = clean(body.style);
  const lyrics = clean(body.lyrics, 8000);
  const language = clean(body.language, 10) || 'en';
  const instrumental = body.instrumental === true;
  const sampleMode = body.sampleMode === true;
  let duration = Number(body.duration);
  if (!Number.isFinite(duration) || duration <= 0) duration = null;
  if (duration) duration = Math.min(Math.max(duration, 10), 300);

  if (!prompt && !style && !lyrics) {
    return json(res, 400, { error: 'Describe your song, or add a style and lyrics.' });
  }

  // Tagged mode gives the model explicit style + lyrics; sample mode lets
  // its language model write everything from one description.
  let content;
  if (sampleMode && prompt && !lyrics) {
    content = prompt;
  } else {
    const caption = style || prompt;
    content = `<prompt>${caption}</prompt>`;
    if (lyrics && !instrumental) content += `\n<lyrics>${lyrics}</lyrics>`;
  }

  const base = (process.env.ACE_MUSIC_API_URL || 'https://api.acemusic.ai').replace(/\/$/, '');
  const payload = {
    model: process.env.ACE_MUSIC_MODEL || 'acemusic/acestep-v1.5-turbo',
    messages: [{ role: 'user', content }],
    stream: false,
    thinking: true,
    instrumental,
    vocal_language: language
  };
  if (duration) payload.duration = duration;
  if (lyrics && !instrumental && !sampleMode) payload.lyrics = lyrics;

  let upstream;
  try {
    upstream = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    return json(res, 502, { error: `Could not reach the music service: ${err.message}` });
  }

  const text = await upstream.text();
  if (!upstream.ok) {
    let detail = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text);
      detail = parsed?.error?.message || parsed?.error || parsed?.message || detail;
    } catch { /* keep raw detail */ }
    return json(res, upstream.status === 401 ? 502 : upstream.status, {
      error: `Music service error (${upstream.status}): ${detail}`
    });
  }

  let data;
  try { data = JSON.parse(text); } catch {
    return json(res, 502, { error: 'Music service returned an unreadable response.' });
  }

  const audioUrl = data?.choices?.[0]?.message?.audio?.[0]?.audio_url?.url || '';
  const match = /^data:audio\/[^;]+;base64,(.+)$/s.exec(audioUrl);
  if (!match) {
    return json(res, 502, { error: 'Music service finished without returning audio. Please try again.' });
  }

  const mp3 = Buffer.from(match[1], 'base64');
  const meta = typeof data?.choices?.[0]?.message?.content === 'string'
    ? data.choices[0].message.content
    : '';

  // Stream the MP3 to the browser. Streamed responses are exempt from
  // Vercel's 4.5 MB response-body cap. Nothing is stored server-side.
  res.statusCode = 200;
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Content-Length', String(mp3.length));
  res.setHeader('Cache-Control', 'no-store');
  if (meta) res.setHeader('X-Song-Meta', encodeURIComponent(meta.slice(0, 1500)));
  const chunk = 64 * 1024;
  for (let i = 0; i < mp3.length; i += chunk) {
    res.write(mp3.subarray(i, i + chunk));
  }
  res.end();
}

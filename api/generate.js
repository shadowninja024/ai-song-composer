// Vercel Function: POST /api/generate
// Uses the current ACE Music API (POST /v1/tasks, model acemusic1.0).
// The old free ACE-Step chat-completions endpoint was retired (HTTP 410).
// No song storage here: we poll the task, download the MP3, stream it to
// the browser, and keep nothing. (ACE keeps its own download link ~7 days.)
//
// Required Vercel environment variable:
//   ACE_MUSIC_API_KEY  (from the ACE Music developer console; the account
//                       needs API credit and acemusic1.0 enabled)
// Optional:
//   ACE_MUSIC_API_URL  (default https://api.acemusic.ai)
//   ACE_MUSIC_MODEL    (default acemusic1.0; or acemusic1.1-preview)

export const config = { maxDuration: 300 };

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function clean(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readJson(response) {
  const text = await response.text();
  try { return { data: JSON.parse(text), text }; }
  catch { return { data: null, text }; }
}

function errorMessage(status, data, text) {
  const msg = data?.error?.message || data?.message || text?.slice(0, 300) || 'Unknown error';
  if (status === 402) return `ACE Music API balance is empty — add API credit in the ACE console, then try again. (${msg})`;
  if (status === 403) return `ACE Music refused the request — check the API key is enabled and the model is enabled in the ACE console. (${msg})`;
  if (status === 401) return `ACE Music rejected the API key — check ACE_MUSIC_API_KEY in Vercel. (${msg})`;
  return `Music service error (${status}): ${msg}`;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST.' });

  const apiKey = process.env.ACE_MUSIC_API_KEY;
  if (!apiKey) {
    return json(res, 503, {
      error:
        'The ACE Music API key is not configured yet. Add ACE_MUSIC_API_KEY in Vercel → Project → Settings → Environment Variables, then redeploy.'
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
  let duration = Number(body.duration);
  if (!Number.isFinite(duration) || duration <= 0) duration = null;
  if (duration) duration = Math.min(Math.max(Math.round(duration), 30), 360);

  let caption = style || prompt;
  if (!caption) return json(res, 400, { error: 'Describe your song, or add a style and lyrics.' });
  const langNames = { hi: 'Hindi', ur: 'Urdu/Hinglish', en: 'English' };
  if (!instrumental && lyrics && langNames[language] && !new RegExp(langNames[language].split('/')[0], 'i').test(caption)) {
    caption = `${caption}, ${langNames[language]} vocals`;
  }

  const base = (process.env.ACE_MUSIC_API_URL || 'https://api.acemusic.ai').replace(/\/$/, '');
  const headers = { Authorization: `Bearer ${apiKey}` };
  const params = {
    model: process.env.ACE_MUSIC_MODEL || 'acemusic1.0',
    caption: caption.slice(0, 2000),
    instrumental,
    formats: ['mp3']
  };
  if (lyrics && !instrumental) params.lyrics = lyrics;
  if (duration) params.duration_sec = duration;

  // Submit one task (idempotency key prevents double charge on retry).
  let submit;
  try {
    submit = await fetch(`${base}/v1/tasks`, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Idempotency-Key': globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`
      },
      body: JSON.stringify({ capability: 'song_generate', params })
    });
  } catch (err) {
    return json(res, 502, { error: `Could not reach the music service: ${err.message}` });
  }
  const submitted = await readJson(submit);
  if (!submit.ok) return json(res, submit.status, { error: errorMessage(submit.status, submitted.data, submitted.text) });

  let task = submitted.data || {};
  const taskId = task.task_id;
  if (!taskId) return json(res, 502, { error: 'Music service did not return a task id.' });

  // Poll until done (Vercel function limit is 300s).
  const deadline = Date.now() + 270000;
  while (task.status !== 'succeeded' && task.status !== 'failed') {
    if (Date.now() > deadline) {
      return json(res, 504, { error: 'The song is taking longer than 4.5 minutes. Please try again with a shorter duration.' });
    }
    await sleep(5000);
    let poll;
    try {
      poll = await fetch(`${base}/v1/tasks/${encodeURIComponent(taskId)}`, { headers });
    } catch { continue; }
    const polled = await readJson(poll);
    if (poll.status === 429 || poll.status >= 500) continue;
    if (!poll.ok) return json(res, poll.status, { error: errorMessage(poll.status, polled.data, polled.text) });
    task = polled.data || {};
  }

  if (task.status !== 'succeeded') {
    const msg = task.error?.message || 'Generation failed. Failed tasks are not charged — please try again.';
    return json(res, 502, { error: msg });
  }

  const audioUrl = task.result?.songs?.[0]?.audio_url;
  if (!audioUrl) return json(res, 502, { error: 'Music service finished without returning audio. Please try again.' });

  // Download and stream the MP3 to the browser; store nothing.
  let audio;
  try {
    audio = await fetch(audioUrl);
  } catch (err) {
    return json(res, 502, { error: `Could not download the finished song: ${err.message}` });
  }
  if (!audio.ok) return json(res, 502, { error: `Could not download the finished song (${audio.status}).` });

  const mp3 = Buffer.from(await audio.arrayBuffer());
  res.statusCode = 200;
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Content-Length', String(mp3.length));
  res.setHeader('Cache-Control', 'no-store');
  const chunk = 64 * 1024;
  for (let i = 0; i < mp3.length; i += chunk) res.write(mp3.subarray(i, i + chunk));
  res.end();
}

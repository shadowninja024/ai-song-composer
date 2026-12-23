// Vercel Function: POST /api/telegram
// Saves a generated song to the owner's Telegram channel/group via a bot.
// The browser sends the audio blob as the request body; title/caption/PIN
// come in headers. Nothing is stored on this server.
//
// Required Vercel environment variables:
//   TELEGRAM_BOT_TOKEN  (from @BotFather; bot must be admin of the channel)
//   TELEGRAM_CHAT_ID    (channel/group id, e.g. -1001234567890, or @channelname)
// Optional:
//   TELEGRAM_SAVE_PIN   (if set, the site asks for this PIN before saving)

export const config = { maxDuration: 120 };

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST.' });

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) {
    return json(res, 503, {
      error:
        'Telegram saving is not configured yet. Add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Vercel → Settings → Environment Variables, then redeploy.'
    });
  }
  const pin = process.env.TELEGRAM_SAVE_PIN;
  if (pin && req.headers['x-save-pin'] !== pin) {
    return json(res, 401, { error: 'Wrong or missing save PIN.' });
  }

  const title = decodeURIComponent(req.headers['x-song-title'] || 'Untitled song').slice(0, 200);
  const caption = decodeURIComponent(req.headers['x-song-caption'] || '').slice(0, 1000);
  const contentType = req.headers['content-type'] || 'audio/mpeg';
  const ext = contentType.includes('wav') ? 'wav' : contentType.includes('flac') ? 'flac' : 'mp3';
  const fileName = `${title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'song'}.${ext}`;

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const audio = Buffer.concat(chunks);
  if (!audio.length) return json(res, 400, { error: 'No audio received.' });
  if (audio.length > 49 * 1024 * 1024) return json(res, 413, { error: 'Song is over Telegram’s 50 MB bot limit.' });

  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('audio', new Blob([audio], { type: contentType }), fileName);
  form.append('title', title);
  form.append('performer', 'AI Song Composer');
  if (caption) form.append('caption', caption);

  let tg;
  try {
    tg = await fetch(`https://api.telegram.org/bot${botToken}/sendAudio`, {
      method: 'POST',
      body: form
    });
  } catch (err) {
    return json(res, 502, { error: `Could not reach Telegram: ${err.message}` });
  }
  const data = await tg.json().catch(() => null);
  if (!tg.ok || !data?.ok) {
    return json(res, 502, {
      error: `Telegram refused the song: ${data?.description || tg.status}. Check the bot is admin of the channel and TELEGRAM_CHAT_ID is correct.`
    });
  }
  return json(res, 200, { ok: true, message_id: data.result?.message_id ?? null });
}

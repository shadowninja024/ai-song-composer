// POST /api/status { colabUrl } -> checks the Colab GPU server /health.
export const config = { maxDuration: 30 };

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST.' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const url = (String(body?.colabUrl || '').match(/https:\/\/[a-z0-9.-]+\.(?:trycloudflare\.com|pinggy-free\.link|pinggy\.link|free\.pinggy\.net|serveo\.net|gradio\.live|loca\.lt)/) || [''])[0];
  if (!/^https:\/\/[a-z0-9.-]+\.(?:trycloudflare\.com|pinggy-free\.link|pinggy\.link|free\.pinggy\.net|serveo\.net|gradio\.live|loca\.lt)$/.test(url)) {
    return json(res, 200, { colab: { connected: false, reason: 'no-url' } });
  }
  try {
    const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return json(res, 200, { colab: { connected: false, reason: `http-${r.status}` } });
    const data = await r.json().catch(() => ({}));
    return json(res, 200, { colab: { connected: true, gpu: data.gpu || 'GPU' } });
  } catch {
    return json(res, 200, { colab: { connected: false, reason: 'unreachable' } });
  }
}

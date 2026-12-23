// Vercel Function: GET /api/quota
// Reads the owner's remaining Hugging Face ZeroGPU quota (GPU-seconds)
// so the site can show how much free generation is left today.

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const token = process.env.HF_TOKEN;
  if (!token) {
    res.statusCode = 503;
    return res.end(JSON.stringify({ error: 'HF_TOKEN is not configured.' }));
  }
  try {
    const r = await fetch('https://huggingface.co/api/spaces/zero-gpu/quota', {
      headers: { Authorization: `Bearer ${token}` }
    });
    const text = await r.text();
    if (!r.ok) {
      res.statusCode = r.status;
      return res.end(JSON.stringify({ error: `Quota check failed (${r.status}).` }));
    }
    const q = JSON.parse(text);
    res.statusCode = 200;
    return res.end(JSON.stringify({
      base: q.base ?? null,
      remaining: q.remaining ?? null,
      resets_at: q.resets_at ?? null,
      overquota_used: q.overquota_used ?? 0
    }));
  } catch (err) {
    res.statusCode = 502;
    return res.end(JSON.stringify({ error: `Could not reach Hugging Face: ${err.message}` }));
  }
}

# AI Song Composer

A Suno-style AI song composer. Describe a song (Simple mode) or write your own
lyrics and style (Custom mode), and ACE-Step 1.5 (free, on Hugging Face) generates a complete song
with sung vocals and instruments.

**No song storage:** the server never saves songs. The MP3 streams straight
to the visitor's browser, where the library is kept locally (IndexedDB).
Songs live only in that browser on that device — clearing site data deletes
them, and there are no sharing links.

## How it works

```
public/index.html   →  the website (static)
api/generate.js     →  Vercel Function; holds the HF token, calls the Space,
                       streams the MP3 back, stores nothing
ACE-Step 1.5        →  official Hugging Face ZeroGPU Space, the engine
```

## Deploy on Vercel

1. Create a free Hugging Face account and a Read access token (Settings → Access Tokens). Free accounts get ~5 minutes of ZeroGPU per day, roughly 5-15 songs; quota resets every 24 hours.
2. Import this repository into Vercel (framework preset: **Other**,
   no build command, output directory: `public` — `vercel.json` already sets
   this).
3. In Vercel → Project → Settings → Environment Variables, add:
   - `HF_TOKEN` = your Hugging Face token
4. Deploy. Open the site, describe a song, tap **Create**.

Optional environment variables: `HF_SPACE_URL` (default the official ACE-Step Space) and `HF_MODEL` (default `acestep-v15-xl-turbo`).

## Notes

- Generation typically takes 15–120 seconds; keep the tab open.
- Vercel Hobby functions can run up to 300 seconds, which covers generation.
  The MP3 is streamed, so Vercel's 4.5 MB response cap does not apply.
- Anyone who can open the site can generate songs using your Hugging Face
  quota. Add rate limiting / sign-in before sharing it widely.
- Only generate content you have the right to use. Check the
  acemusic.ai terms for commercial use of generated songs.

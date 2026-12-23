# AI Song Composer

A Suno-style AI song composer. Describe a song (Simple mode) or write your own
lyrics and style (Custom mode), and ACE-Step 1.5 generates a complete song
with sung vocals and instruments.

**No song storage:** the server never saves songs. The MP3 streams straight
to the visitor's browser, where the library is kept locally (IndexedDB).
Songs live only in that browser on that device — clearing site data deletes
them, and there are no sharing links.

## How it works

```
public/index.html   →  the website (static)
api/generate.js     →  Vercel Function; holds the API key, calls ACE-Step,
                       streams the MP3 back, stores nothing
ACE-Step 1.5        →  acemusic.ai cloud API, the generation engine
```

## Deploy on Vercel

1. Get a free API key from https://acemusic.ai/playground/api-key
2. Import this repository into Vercel (framework preset: **Other**,
   no build command, output directory: `public` — `vercel.json` already sets
   this).
3. In Vercel → Project → Settings → Environment Variables, add:
   - `ACE_MUSIC_API_KEY` = your key
4. Deploy. Open the site, describe a song, tap **Create**.

Optional environment variables: `ACE_MUSIC_API_URL` (default
`https://api.acemusic.ai`), `ACE_MUSIC_MODEL` (default
`acemusic/acestep-v1.5-turbo`).

## Notes

- Generation typically takes 15–120 seconds; keep the tab open.
- Vercel Hobby functions can run up to 300 seconds, which covers generation.
  The MP3 is streamed, so Vercel's 4.5 MB response cap does not apply.
- Anyone who can open the site can generate songs using your API key's
  quota. Add rate limiting / sign-in before sharing it widely.
- Only generate content you have the right to use. Check the ACE-Step /
  acemusic.ai terms for commercial use of generated songs.

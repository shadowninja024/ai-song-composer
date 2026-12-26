# Remix Backend v3.0 (VPS)
Python + numpy + ffmpeg. Token-protected, localhost only, memory/CPU capped so url-bin and Shadow-VPN are not disrupted.
Install: upload folder to VPS, `bash install.sh`, then expose 127.0.0.1:8791 via Cloudflare Tunnel / reverse proxy and paste URL + printed token into the website Remix Studio.
Samples: GareBear99/Phonk_Producer_Toolkit, free for music production, credit TizWildin Entertainment. Synth fallback if download fails.
Demucs stem separation is NOT included: 1-core/2GB VPS is too small to run it safely beside existing services. Engine uses loop-chop + analysis + real samples instead.

#!/bin/bash
set -e
cd "$(dirname "$0")"
python3 -m venv .venv
.venv/bin/pip install -q numpy
mkdir -p samples
# Real phonk one-shots from GareBear99/Phonk_Producer_Toolkit (free for music production; credit TizWildin Entertainment)
if [ ! -d toolkit ]; then git clone --depth 1 https://github.com/GareBear99/Phonk_Producer_Toolkit toolkit || echo "sample download failed - synth fallback will be used"; fi
python3 - <<'PY'
import os,shutil,glob
want={'kick':['kick'],'snare':['snare','clap'],'hat':['hat'],'cowbell':['cowbell'],'808':['808']}
for key,words in want.items():
    for f in glob.glob('toolkit/**/*.wav',recursive=True):
        if any(w in os.path.basename(f).lower() for w in words):
            shutil.copy(f,f'samples/{key}.wav');print('sample',key,'<-',f);break
PY
TOKEN=$(python3 -c "import secrets;print(secrets.token_hex(16))")
cat > remix.env <<EOF
REMIX_TOKEN=$TOKEN
REMIX_PORT=8791
EOF
cat > /etc/systemd/system/remix-backend.service <<EOF
[Unit]
Description=AI Song Composer Remix Backend
After=network.target
[Service]
WorkingDirectory=$(pwd)
EnvironmentFile=$(pwd)/remix.env
ExecStart=$(pwd)/.venv/bin/python server.py
Restart=on-failure
MemoryMax=1200M
CPUQuota=80%
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload && systemctl enable --now remix-backend
sleep 2; curl -s http://127.0.0.1:8791/health; echo
echo "REMIX TOKEN (paste into website Remix Studio VPS section): $TOKEN"
echo "Next: expose via Cloudflare Tunnel or reverse proxy to 127.0.0.1:8791, paste that URL + token into the website."

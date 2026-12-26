# NEXUS Free Terminal & Cloud Linux Runner

NEXUS runs a **Hybrid Free Terminal**:
- **Browser Terminal (Built-in, ₹0 forever, unlimited):** Zero setup — works right inside `/app` → **Terminal** with a persistent IndexedDB `/workspace`, 35+ Unix commands (`ls`, `grep`, `jq`, `sed`, `awk`, pipes, heredocs), sandboxed `node` JS, and lazy-loaded real **Pyodide CPython 3.12 WASM** (`python3`).
- **Cloud Linux Runner (Optional, for `git`, `npm`, `pip`, `ffmpeg`, Docker, raw `curl`):** Deploy this folder to ANY free host below and set two secrets on Cloudflare Worker `nexus-a1`:
  - `SANDBOX_RUNNER_URL` = your public `https://...` runner URL
  - `SANDBOX_RUNNER_TOKEN` = strong random secret

## Option 1: Modal Starter ($30/mo Renewable Free Credits — Easiest)
```bash
pip install modal
modal setup
modal secret create nexus-sandbox SANDBOX_RUNNER_TOKEN="$(openssl rand -hex 24)"
modal deploy sandbox-runner/modal_app.py
```
Copy the printed `https://...modal.run` URL into `SANDBOX_RUNNER_URL`.

## Option 2: Oracle Cloud Always Free (2 OCPU / 12 GB ARM VM + 200 GB Storage)
```bash
cd sandbox-runner
docker build -t nexus-runner .
docker run -d --restart unless-stopped -p 8787:8787 \
  -e SANDBOX_RUNNER_TOKEN="<your-token>" \
  -v nexus_data:/data \
  nexus-runner
```
Expose over HTTPS via Caddy / Nginx / `cloudflared tunnel`.

## Option 3: Android Termux / Personal PC (₹0, Unlimited)
```bash
bash sandbox-runner/termux-start.sh
# In another tab:
cloudflared tunnel --url http://127.0.0.1:8787
```

## Security Model
- Constant-time Bearer auth (`SANDBOX_RUNNER_TOKEN`); never passed into child shells.
- Strict per-`userId` + per-`sessionId` `/workspace` isolation with path-traversal protection.
- Shared safety classifier auto-runs safe commands, requires explicit user confirmation (`Approve & Run`) for dangerous commands (`rm -rf`, `sudo`, force push, deploys, reading `.env`/SSH keys), and blocks destructive system wipes/fork bombs.

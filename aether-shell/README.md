# NEXUS A1 — AETHER SHELL

A separate, local-PC-hosted Linux execution service for NEXUS A1. This project lives under `aether-shell/` and does not change the production Cloudflare Worker `nexus-a1`.

## Architecture

- FastAPI control service runs on the PC and talks to the local Docker daemon.
- Each command runs in a fresh Debian container using Docker's `runsc` runtime (gVisor).
- Per-user workspace directories are bind-mounted at `/workspace` and persist across executions.
- Containers have no network, no capabilities, no privilege escalation, CPU/RAM/PID limits, a read-only root filesystem, and a short timeout.
- Android can reach the PC service over a private network or a Cloudflare Tunnel protected by Cloudflare Access. Do not expose the API directly to the public internet.

## Requirements

- Linux PC (recommended for Docker + gVisor; Windows/macOS need a Linux VM and have different runtime constraints).
- Docker Engine.
- gVisor `runsc` installed and registered as a Docker runtime.
- Python 3.11+ on the host.

Verify gVisor:

```bash
docker info --format '{{json .Runtimes}}'
docker run --rm --runtime=runsc hello-world
```

If `runsc` is not listed, follow the official gVisor Docker installation guide before starting the service.

## Start

```bash
cd aether-shell
cp .env.example .env
# Set a long random AETHER_API_TOKEN in .env
python3 -m venv .venv
. .venv/bin/activate
pip install -r runner/requirements.txt
docker build -t nexus-aether-sandbox:debian runner
AETHER_API_TOKEN="$(grep '^AETHER_API_TOKEN=' .env | cut -d= -f2-)" \
  AETHER_WORKSPACE_ROOT="$PWD/workspaces" \
  uvicorn runner.app:app --host 127.0.0.1 --port 8788
```

The API binds to localhost by default. Put a private access layer in front of it for Android/remote access.

## API v1

All endpoints except `GET /health` require `Authorization: Bearer <AETHER_API_TOKEN>`.

### Execute

`POST /v1/execute`

```json
{
  "user_id": "akhil",
  "command": "python3 -c 'print(1 + 1)'",
  "timeout_seconds": 20
}
```

Returns an exit code, stdout, stderr and duration. The command runs inside an isolated container with network disabled. A fresh container is created per request; files in `/workspace` persist.

### Resources

`GET /v1/resources` returns host-visible CPU count, memory and workspace disk usage.

### Workspace files

- `GET /v1/files?user_id=akhil&path=.`
- `GET /v1/files/read?user_id=akhil&path=project/main.py`
- `PUT /v1/files/write` with JSON `{"user_id":"akhil","path":"project/main.py","content":"print('hello')"}`

Paths are constrained to the selected user's workspace.

## Security notes

- Do not use the default/example token.
- Keep the service bound to localhost.
- Use Cloudflare Access or a private VPN for remote access.
- The API token is a bootstrap credential; before multi-user production, replace it with per-user identity tokens issued by the NEXUS backend.
- gVisor reduces the host-kernel attack surface but is not a guarantee of perfect isolation.
- This first version does not provide interactive TTY sessions, package installation on the host, or arbitrary container networking.
- Review commands and data before running them. Destructive workspace operations should be approved by the user.

## Android connector

The Android helper can call this API with curl. Set the URL and token in a private local config; never commit credentials.

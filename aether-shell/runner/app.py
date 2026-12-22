from __future__ import annotations

import hmac
import os
import re
import selectors
import shutil
import subprocess
import time
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from pydantic import BaseModel, Field

APP_ROOT = Path(__file__).resolve().parent.parent
WORKSPACE_ROOT = Path(os.getenv("AETHER_WORKSPACE_ROOT", str(APP_ROOT / "workspaces"))).resolve()
API_TOKEN = os.getenv("AETHER_API_TOKEN", "")
IMAGE = os.getenv("AETHER_SANDBOX_IMAGE", "nexus-aether-sandbox:debian")
RUNTIME = os.getenv("AETHER_SANDBOX_RUNTIME", "runsc")
MAX_TIMEOUT = int(os.getenv("AETHER_MAX_TIMEOUT_SECONDS", "60"))
MAX_OUTPUT = int(os.getenv("AETHER_MAX_OUTPUT_BYTES", "200000"))
CPU_LIMIT = os.getenv("AETHER_CPU_LIMIT", "1")
MEMORY_LIMIT = os.getenv("AETHER_MEMORY_LIMIT", "512m")
PIDS_LIMIT = os.getenv("AETHER_PIDS_LIMIT", "128")

app = FastAPI(title="NEXUS A1 AETHER SHELL", version="1.0.0")


def require_auth(authorization: Annotated[str | None, Header()] = None) -> None:
    if not API_TOKEN or API_TOKEN == "replace-with-a-long-random-secret":
        raise HTTPException(status_code=503, detail="AETHER_API_TOKEN is not configured")
    expected = f"Bearer {API_TOKEN}"
    if not authorization or not hmac.compare_digest(authorization, expected):
        raise HTTPException(status_code=401, detail="Unauthorized")


Auth = Annotated[None, Depends(require_auth)]


def user_workspace(user_id: str) -> Path:
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", user_id):
        raise HTTPException(status_code=400, detail="Invalid user_id")
    path = (WORKSPACE_ROOT / user_id).resolve()
    if path.parent != WORKSPACE_ROOT:
        raise HTTPException(status_code=400, detail="Invalid workspace")
    path.mkdir(parents=True, exist_ok=True)
    return path


def safe_path(user_id: str, relative_path: str) -> Path:
    root = user_workspace(user_id)
    candidate = (root / relative_path).resolve()
    if candidate != root and root not in candidate.parents:
        raise HTTPException(status_code=400, detail="Path escapes workspace")
    return candidate


class ExecuteRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)
    command: str = Field(min_length=1, max_length=8000)
    timeout_seconds: int = Field(default=30, ge=1, le=MAX_TIMEOUT)


class WriteRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)
    path: str = Field(min_length=1, max_length=1024)
    content: str = Field(max_length=1_000_000)


@app.get("/health")
def health():
    return {"ok": True, "service": "aether-shell", "version": "1.0.0"}


@app.post("/v1/execute", dependencies=[Depends(require_auth)])
def execute(req: ExecuteRequest):
    workspace = user_workspace(req.user_id)
    command = [
        "docker", "run", "--rm",
        "--runtime", RUNTIME,
        "--network", "none",
        "--read-only",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges:true",
        "--pids-limit", PIDS_LIMIT,
        "--memory", MEMORY_LIMIT,
        "--cpus", CPU_LIMIT,
        "--tmpfs", "/tmp:rw,nosuid,nodev,size=64m",
        "--user", "10001:10001",
        "--env", "HOME=/tmp",
        "--mount", f"type=bind,src={workspace},dst=/workspace",
        "--workdir", "/workspace",
        "--entrypoint", "/bin/bash",
        IMAGE, "-lc", req.command,
    ]
    started = time.monotonic()
    try:
        process = subprocess.Popen(
            command,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        selector = selectors.DefaultSelector()
        selector.register(process.stdout, selectors.EVENT_READ, "stdout")
        selector.register(process.stderr, selectors.EVENT_READ, "stderr")
        buffers = {"stdout": bytearray(), "stderr": bytearray()}
        total_bytes = 0
        truncated = False
        timed_out = False
        deadline = started + req.timeout_seconds

        while selector.get_map():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                timed_out = True
                process.kill()
                break
            for key, _ in selector.select(timeout=min(0.2, remaining)):
                chunk = os.read(key.fileobj.fileno(), 65536)
                if not chunk:
                    selector.unregister(key.fileobj)
                    continue
                room = max(0, MAX_OUTPUT - total_bytes)
                if room:
                    buffers[key.data].extend(chunk[:room])
                    total_bytes += min(len(chunk), room)
                if len(chunk) > room:
                    truncated = True
                    process.kill()
                    break
            if process.poll() is not None and not selector.get_map():
                break

        if process.poll() is None:
            process.wait(timeout=2)
        selector.close()
        stdout = buffers["stdout"].decode("utf-8", errors="replace")
        stderr = buffers["stderr"].decode("utf-8", errors="replace")
        if timed_out:
            stderr += f"\\nExecution exceeded {req.timeout_seconds} seconds and was stopped."
        return {
            "status": "timed_out" if timed_out else "completed",
            "exit_code": None if timed_out else process.returncode,
            "stdout": stdout,
            "stderr": stderr,
            "output_truncated": truncated,
            "duration_ms": round((time.monotonic() - started) * 1000),
        }
    except FileNotFoundError:
        raise HTTPException(status_code=503, detail="Docker CLI is not installed or not on PATH")
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Execution service error: {type(exc).__name__}")


@app.get("/v1/files", dependencies=[Depends(require_auth)])
def list_files(
    user_id: str = Query(...),
    path: str = Query(default="."),
):
    target = safe_path(user_id, path)
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=404, detail="Directory not found")
    entries = []
    for item in sorted(target.iterdir(), key=lambda p: p.name.lower())[:500]:
        entries.append({
            "name": item.name,
            "type": "directory" if item.is_dir() else "file",
            "size": item.stat().st_size if item.is_file() else None,
        })
    return {"path": path, "entries": entries}


@app.get("/v1/files/read", dependencies=[Depends(require_auth)])
def read_file(user_id: str = Query(...), path: str = Query(...)):
    target = safe_path(user_id, path)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    if target.stat().st_size > 1_000_000:
        raise HTTPException(status_code=413, detail="File exceeds 1 MB read limit")
    return {"path": path, "content": target.read_text(encoding="utf-8", errors="replace")}


@app.put("/v1/files/write", dependencies=[Depends(require_auth)])
def write_file(req: WriteRequest):
    target = safe_path(req.user_id, req.path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(req.content, encoding="utf-8")
    return {"ok": True, "path": req.path, "bytes": len(req.content.encode("utf-8"))}


@app.get("/v1/resources", dependencies=[Depends(require_auth)])
def resources():
    usage = shutil.disk_usage(WORKSPACE_ROOT if WORKSPACE_ROOT.exists() else APP_ROOT)
    return {
        "cpu_count": os.cpu_count(),
        "workspace_disk_total_bytes": usage.total,
        "workspace_disk_used_bytes": usage.used,
        "workspace_disk_free_bytes": usage.free,
        "sandbox_runtime": RUNTIME,
        "sandbox_image": IMAGE,
    }

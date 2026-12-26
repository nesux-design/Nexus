"""
NEXUS Cloud Linux Terminal & Sandbox Runner on Modal (Persistent Volume + full data/dev stack)

Deploy:
  pip install modal
  modal setup
  modal secret create nexus-sandbox SANDBOX_RUNNER_TOKEN="$(openssl rand -hex 24)"
  modal deploy sandbox-runner/modal_app.py

Then set in Cloudflare Worker (nexus-a1) Secrets:
  SANDBOX_RUNNER_URL   = https://<your-workspace>--nexus-sandbox-api.modal.run
  SANDBOX_RUNNER_TOKEN = <same-strong-random-token>
"""
import hmac
import os
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
import modal

app = modal.App("nexus-sandbox")
vol = modal.Volume.from_name("nexus-sandbox-data", create_if_missing=True)

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install(
        "bash", "build-essential", "curl", "fd-find", "ffmpeg", "git",
        "imagemagick", "jq", "nodejs", "npm", "ripgrep", "sqlite3",
        "tree", "unzip", "wget", "zip",
    )
    .run_commands("ln -sf /usr/bin/fdfind /usr/local/bin/fd", "npm install -g typescript tsx esbuild")
    .pip_install(
        "fastapi[standard]", "numpy", "pandas", "scipy", "matplotlib",
        "seaborn", "scikit-learn", "sympy", "pillow", "opencv-python-headless",
        "pypdf", "python-docx", "openpyxl", "python-pptx", "reportlab",
        "beautifulsoup4", "lxml", "requests", "httpx", "pytest",
    )
)

DATA_ROOT = Path("/data")

BLOCKED = [
    re.compile(r":\(\)\s*\{\s*:\|\s*:\s*&\s*\}\s*;\s*:"),
    re.compile(r"\bmkfs(\.[a-z0-9]+)?\b", re.I),
    re.compile(r"\bdd\b[\s\S]*\bof=/dev/", re.I),
    re.compile(r"\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-rf|-fr)\s+(/|/\*|\.\.|\.\./\*|~/\*?)\s*($|[;&|])", re.I),
]
DANGEROUS = [
    re.compile(r"\brm\s+(-[a-z]*r[a-z]*|--recursive)\b", re.I),
    re.compile(r"\bsudo\b|\bsu\s+-", re.I),
    re.compile(r"\bgit\s+(push\b[\s\S]*(--force|\s-f\b)|reset\s+--hard|clean\s+-[a-z]*f[a-z]*d)", re.I),
    re.compile(r"\b(curl|wget)\b[\s\S]*\|\s*(sh|bash|zsh|python3?|node)\b", re.I),
    re.compile(r"\b(printenv|env\s*\|\s*grep|cat\s+~?/?\.ssh/)", re.I),
]


def _safe_id(raw: str, fallback: str = "default") -> str:
    return re.sub(r"[^a-zA-Z0-9._-]", "_", str(raw or ""))[:64] or fallback


def _workspace(user_id: str, session_id: str) -> Path:
    ws = DATA_ROOT / _safe_id(user_id, "user") / _safe_id(session_id, "default") / "workspace"
    ws.mkdir(parents=True, exist_ok=True)
    return ws


def _resolve_inside(ws: Path, rel: str) -> Path:
    s = str(rel or ".").strip()
    if s in ("/workspace", "/workspace/"):
        return ws
    if s.startswith("/workspace/"):
        s = s[len("/workspace/"):]
    if s.startswith("/"):
        raise ValueError("Path must stay inside /workspace")
    target = (ws / s).resolve()
    ws_r = ws.resolve()
    if target != ws_r and not str(target).startswith(str(ws_r) + os.sep):
        raise ValueError("Path traversal blocked")
    return target


@app.function(
    image=image,
    volumes={"/data": vol},
    secrets=[modal.Secret.from_name("nexus-sandbox")],
    timeout=180,
)
@modal.asgi_app()
def api():
    from fastapi import FastAPI, Header, HTTPException, Request

    web = FastAPI(title="NEXUS Cloud Linux Runner")

    def verify_auth(authorization: str | None):
        expected = os.environ.get("SANDBOX_RUNNER_TOKEN", "").strip()
        if not expected:
            raise HTTPException(status_code=500, detail="SANDBOX_RUNNER_TOKEN missing in Modal secret")
        got = (authorization or "").removeprefix("Bearer ").strip()
        if not hmac.compare_digest(got, expected):
            raise HTTPException(status_code=401, detail="Unauthorized")

    def clean_env(cwd: str) -> dict[str, str]:
        return {
            "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
            "HOME": cwd,
            "LANG": "C.UTF-8",
            "PYTHONUNBUFFERED": "1",
        }

    @web.get("/health")
    def health():
        return {"ok": True, "service": "nexus-modal-runner"}

    @web.post("/terminal")
    async def terminal(req: Request, authorization: str | None = Header(default=None)):
        verify_auth(authorization)
        body = await req.json()
        cmd = str(body.get("command") or "").strip()
        if not cmd:
            raise HTTPException(status_code=400, detail="command is required")
        if any(p.search(cmd) for p in BLOCKED):
            return {"success": False, "risk": "blocked", "error": "Command blocked for safety", "exitCode": 126}
        if any(p.search(cmd) for p in DANGEROUS) and body.get("approveDangerous") is not True:
            return {"success": False, "needsApproval": True, "risk": "dangerous", "error": "Approval required"}
        ws = _workspace(body.get("userId"), body.get("sessionId"))
        try:
            cwd = _resolve_inside(ws, body.get("cwd") or "/workspace")
        except ValueError:
            cwd = ws
        timeout_s = min(max(int(body.get("timeoutMs") or 30000) / 1000.0, 1.0), 120.0)
        t0 = time.monotonic()
        marker = "__NX_CWD_END__"
        wrapped = f'{cmd}\n__ec=$?\nprintf "\\n{marker}:%s\\n" "$(pwd)"\nexit $__ec'
        try:
            p = subprocess.run(
                ["bash", "-c", wrapped],
                cwd=str(cwd),
                env=clean_env(str(cwd)),
                capture_output=True,
                text=True,
                timeout=timeout_s,
            )
            stdout, stderr, rc = p.stdout[:80000], p.stderr[:20000], p.returncode
        except subprocess.TimeoutExpired:
            stdout, stderr, rc = "", f"Timed out after {timeout_s:.0f}s", 124
        next_cwd = "/workspace"
        if f"\n{marker}:" in stdout:
            stdout, tail = stdout.rsplit(f"\n{marker}:", 1)
            raw_cwd = Path(tail.strip()).resolve()
            ws_r = ws.resolve()
            if raw_cwd == ws_r:
                next_cwd = "/workspace"
            elif str(raw_cwd).startswith(str(ws_r) + os.sep):
                next_cwd = "/workspace/" + str(raw_cwd.relative_to(ws_r)).replace("\\", "/")
        vol.commit()
        return {
            "success": rc == 0,
            "stdout": stdout,
            "stderr": stderr,
            "exitCode": rc,
            "cwd": next_cwd,
            "durationMs": int((time.monotonic() - t0) * 1000),
        }

    @web.post("/files")
    async def files(req: Request, authorization: str | None = Header(default=None)):
        verify_auth(authorization)
        body = await req.json()
        ws = _workspace(body.get("userId"), body.get("sessionId"))
        op = str(body.get("op") or "list")
        if op == "list":
            items = []
            for p in ws.rglob("*"):
                if len(items) >= 250 or ".git" in p.parts:
                    break
                rel = "/workspace/" + str(p.relative_to(ws)).replace("\\", "/")
                items.append({"path": rel, "type": "dir" if p.is_dir() else "file", "size": p.stat().st_size if p.is_file() else 0})
            return {"success": True, "files": items}
        target = _resolve_inside(ws, body.get("path") or "")
        if op == "read":
            return {"success": True, "path": body.get("path"), "content": target.read_text(encoding="utf-8")[:512000]}
        if op == "write":
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(str(body.get("content") or ""), encoding="utf-8")
            vol.commit()
            return {"success": True, "path": body.get("path")}
        if op == "delete":
            if target.resolve() == ws.resolve():
                raise HTTPException(status_code=400, detail="Cannot delete workspace root")
            if target.is_dir():
                shutil.rmtree(target, ignore_errors=True)
            elif target.exists():
                target.unlink()
            vol.commit()
            return {"success": True}
        raise HTTPException(status_code=400, detail="Unsupported op")

    @web.post("/")
    @web.post("/execute")
    async def execute(req: Request, authorization: str | None = Header(default=None)):
        verify_auth(authorization)
        body = await req.json()
        lang = str(body.get("language") or "python").lower()
        code = str(body.get("code") or "")
        ws = _workspace(body.get("userId"), body.get("sessionId"))
        timeout_s = min(max(int(body.get("timeoutMs") or 25000) / 1000.0, 1.0), 120.0)
        with tempfile.TemporaryDirectory(dir=str(ws)) as tmp:
            if lang in ("python", "py", "python3"):
                fp = Path(tmp) / "main.py"
                fp.write_text(code, encoding="utf-8")
                cmd = ["python3", str(fp)]
            elif lang in ("node", "js", "javascript"):
                fp = Path(tmp) / "main.mjs"
                fp.write_text(code, encoding="utf-8")
                cmd = ["node", str(fp)]
            elif lang in ("bash", "sh", "shell"):
                fp = Path(tmp) / "main.sh"
                fp.write_text(code, encoding="utf-8")
                cmd = ["bash", str(fp)]
            else:
                return {"success": False, "error": f"Unsupported language: {lang}", "exitCode": 1}
            try:
                p = subprocess.run(cmd, cwd=tmp, input=str(body.get("stdin") or ""), env=clean_env(tmp), capture_output=True, text=True, timeout=timeout_s)
                stdout, stderr, rc = p.stdout[:80000], p.stderr[:20000], p.returncode
            except subprocess.TimeoutExpired:
                stdout, stderr, rc = "", f"Timed out after {timeout_s:.0f}s", 124
            return {"success": rc == 0, "stdout": stdout, "stderr": stderr, "exitCode": rc}

    return web

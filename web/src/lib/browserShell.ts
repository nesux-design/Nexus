/**
 * NEXUS Free Browser Terminal — POSIX-lite Shell + Persistent IndexedDB Virtual FS
 * Zero server cost (₹0 forever), unlimited commands, real JS + Python 3.12 (Pyodide WASM) via isolated /terminal-runtime iframe.
 */

export type TerminalRisk = "safe" | "dangerous" | "blocked";

export interface RiskCheck {
  risk: TerminalRisk;
  reason: string;
}

const BLOCKED_RULES: Array<[RegExp, string]> = [
  [/:\(\)\s*\{\s*:\|\s*:\s*&\s*\}\s*;\s*:/, "Fork bomb detected"],
  [/\bmkfs(\.[a-z0-9]+)?\b/i, "Filesystem format command is blocked"],
  [/\bdd\b[\s\S]*\bof=\/dev\//i, "Raw block-device write is blocked"],
  [/\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-rf|-fr)\s+(\/|\/\*|\.\.|\.\.\/\*|~\/\*?)\s*($|[;&|])/i, "Destructive delete on root/home/parent is blocked"],
  [/\bchmod\s+(-[a-z]*R[a-z]*\s+)?777\s+\/(\s|$)/i, "Recursive chmod 777 on root is blocked"],
  [/>\s*\/etc\/(passwd|shadow|sudoers|hosts)\b/i, "System file overwrite is blocked"],
  [/>\s*\/dev\/(sd[a-z]|nvme|mmcblk)/i, "Raw disk overwrite is blocked"]
];

const DANGEROUS_RULES: Array<[RegExp, string]> = [
  [/\brm\s+(-[a-z]*r[a-z]*|--recursive)\b/i, "Recursive delete (rm -r)"],
  [/\bsudo\b|\bsu\s+-/i, "Privilege escalation (sudo/su)"],
  [/\b(shutdown|reboot|halt|poweroff|init\s+0|init\s+6)\b/i, "System power control command"],
  [/\b(chmod|chown)\s+-R\b/i, "Recursive permission/ownership change"],
  [/\bgit\s+push\b[\s\S]*(--force|\s-f\b|--force-with-lease)/i, "Force git push can overwrite remote history"],
  [/\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f[a-z]*d|clean\s+-[a-z]*d[a-z]*f|branch\s+-D)\b/i, "Destructive git operation"],
  [/\b(wrangler\s+deploy|npm\s+publish|pnpm\s+publish|docker\s+push|terraform\s+apply|kubectl\s+delete)\b/i, "Production deploy/publish/delete command"],
  [/\b(curl|wget)\b[\s\S]*\|\s*(sh|bash|zsh|python3?|node)\b/i, "Piping remote script directly into shell"],
  [/\b(printenv|env\s*\|\s*grep|cat\s+~?\/?\.ssh\/|cat\s+.*(\.env|id_rsa|id_ed25519))/i, "Reads environment secrets or SSH keys"],
  [/\b(kill\s+-9|pkill|killall)\b/i, "Force-terminates running processes"],
  [/\bdrop\s+(table|database)\b|\btruncate\s+table\b/i, "Destructive SQL operation"]
];

export function classifyTerminalCommand(command: string): RiskCheck {
  const cmd = String(command || "").trim();
  if (!cmd) return { risk: "safe", reason: "" };
  for (const [re, reason] of BLOCKED_RULES) {
    if (re.test(cmd)) return { risk: "blocked", reason };
  }
  for (const [re, reason] of DANGEROUS_RULES) {
    if (re.test(cmd)) return { risk: "dangerous", reason };
  }
  return { risk: "safe", reason: "" };
}

export interface FsEntry {
  path: string;
  type: "file" | "dir";
  size: number;
}

export interface FsOp {
  op: "write" | "delete" | "mkdir";
  path: string;
  content?: string;
}

export interface RuntimeBridgeRequest {
  type: "nx_rt_run_js" | "nx_rt_run_py";
  code: string;
  args?: string[];
  cwd: string;
  stdin?: string;
  filename?: string;
  env?: Record<string, string>;
  files: Record<string, string>;
  printReturn?: boolean;
  pipPackage?: string;
  autoPackages?: boolean;
}

export interface RuntimeBridgeResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  fsOps: FsOp[];
  images?: Array<{ name: string; dataUrl: string }>;
}

export interface ShellResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  cwd: string;
  clear?: boolean;
  durationMs: number;
  images?: Array<{ name: string; dataUrl: string }>;
}

const DB_NAME = "nx_terminal_fs_v1";
const STORE_NAME = "files";

const DEFAULT_FILES: Record<string, string> = {
  "/workspace/README.md": `# NEXUS Workspace

Persistent POSIX-lite shell and Python 3.12 runtime (IndexedDB backed).

Examples:
- \`ls -la\`
- \`python3 hello.py\`  *(Pyodide CPython 3.12 with auto-loaded numpy, pandas, matplotlib, scipy, sympy, scikit-learn)*
- \`node -e "console.log([1,2,3,4].reduce((a,b)=>a+b,0))"\`
- \`jq '.items[].name' demo.json\`
- \`grep -n "Laptop" sales.csv\`

Connect **Cloud Linux** in Settings → Terminal for \`git\`, \`npm\`, \`pnpm\`, \`ffmpeg\`, \`gcc\`, and native Linux packages.
`,
  "/workspace/hello.py": `import csv

total = 0
with open("sales.csv", "r", encoding="utf-8") as f:
    for row in csv.DictReader(f):
        amt = int(row["qty"]) * int(row["price"])
        total += amt
        print(f"{row['product']}: Rs {amt:,}")

print(f"\\nTotal Revenue: Rs {total:,}")
`,
  "/workspace/demo.json": JSON.stringify({
    app: "NEXUS AI",
    runtime: "hybrid-terminal",
    items: [
      { id: 1, name: "Local Shell", runtime: "browser" },
      { id: 2, name: "Python 3.12 WASM", runtime: "pyodide" },
      { id: 3, name: "Cloud Linux Runner", runtime: "container" }
    ]
  }, null, 2) + "\n",
  "/workspace/sales.csv": `product,qty,price
Laptop,2,55000
Phone,5,22000
Headphones,8,2500
Monitor,3,18000
`
};

function idbOpen(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export class VirtualFS {
  files = new Map<string, string>();
  dirs = new Set<string>(["/", "/workspace", "/home", "/home/user", "/tmp"]);
  private db: IDBDatabase | null = null;
  private ready = false;

  async init(): Promise<void> {
    if (this.ready) return;
    this.db = await idbOpen();
    if (this.db) {
      const loaded = await this.loadAllFromIdb();
      if (loaded.length > 0) {
        for (const [k, v] of loaded) {
          if (k.startsWith("__dir__:")) {
            this.dirs.add(k.slice(8));
          } else {
            this.files.set(k, v);
            this.ensureParents(k);
          }
        }
        this.ready = true;
        return;
      }
    }
    await this.resetToDefaults();
    this.ready = true;
  }

  private loadAllFromIdb(): Promise<Array<[string, string]>> {
    return new Promise((resolve) => {
      if (!this.db) return resolve([]);
      try {
        const tx = this.db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const out: Array<[string, string]> = [];
        const req = store.openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return resolve(out);
          out.push([String(cur.key), String(cur.value)]);
          cur.continue();
        };
        req.onerror = () => resolve(out);
      } catch {
        resolve([]);
      }
    });
  }

  private persist(key: string, val: string | null): void {
    if (!this.db) return;
    try {
      const tx = this.db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      if (val === null) store.delete(key);
      else store.put(val, key);
    } catch {}
  }

  async resetToDefaults(): Promise<void> {
    this.files.clear();
    this.dirs = new Set<string>(["/", "/workspace", "/home", "/home/user", "/tmp"]);
    if (this.db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = this.db!.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
    for (const [k, v] of Object.entries(DEFAULT_FILES)) {
      this.writeFile(k, v);
    }
  }

  normalize(p: string, cwd = "/workspace"): string {
    let s = String(p || "").trim();
    if (!s || s === "~") return "/home/user";
    if (s.startsWith("~/")) s = "/home/user/" + s.slice(2);
    if (!s.startsWith("/")) s = (cwd.endsWith("/") ? cwd : cwd + "/") + s;
    const out: string[] = [];
    for (const seg of s.split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") out.pop();
      else out.push(seg);
    }
    return "/" + out.join("/");
  }

  private ensureParents(p: string): void {
    const segs = p.split("/").filter(Boolean);
    let cur = "";
    for (let i = 0; i < segs.length - 1; i++) {
      cur += "/" + segs[i];
      if (!this.dirs.has(cur)) {
        this.dirs.add(cur);
        this.persist(`__dir__:${cur}`, "1");
      }
    }
  }

  exists(p: string): boolean {
    return this.files.has(p) || this.dirs.has(p);
  }

  isDir(p: string): boolean {
    return this.dirs.has(p);
  }

  isFile(p: string): boolean {
    return this.files.has(p);
  }

  mkdir(p: string): void {
    const segs = p.split("/").filter(Boolean);
    let cur = "";
    for (const s of segs) {
      cur += "/" + s;
      if (!this.dirs.has(cur)) {
        this.dirs.add(cur);
        this.persist(`__dir__:${cur}`, "1");
      }
    }
  }

  writeFile(p: string, content: string): void {
    this.ensureParents(p);
    this.files.set(p, content);
    this.persist(p, content);
  }

  readFile(p: string): string | null {
    return this.files.has(p) ? (this.files.get(p) ?? "") : null;
  }

  deletePath(p: string, recursive = false): { ok: boolean; error?: string } {
    if (p === "/" || p === "/workspace" || p === "/home" || p === "/home/user") {
      return { ok: false, error: `Refusing to delete protected directory: ${p}` };
    }
    if (this.files.has(p)) {
      this.files.delete(p);
      this.persist(p, null);
      return { ok: true };
    }
    if (this.dirs.has(p)) {
      const pref = p + "/";
      const childFiles = Array.from(this.files.keys()).filter((k) => k.startsWith(pref));
      const childDirs = Array.from(this.dirs).filter((k) => k.startsWith(pref));
      if (!recursive && (childFiles.length || childDirs.length)) {
        return { ok: false, error: `rm: ${p}: is a directory (use -r)` };
      }
      for (const cf of childFiles) {
        this.files.delete(cf);
        this.persist(cf, null);
      }
      for (const cd of childDirs) {
        this.dirs.delete(cd);
        this.persist(`__dir__:${cd}`, null);
      }
      this.dirs.delete(p);
      this.persist(`__dir__:${p}`, null);
      return { ok: true };
    }
    return { ok: false, error: `rm: ${p}: No such file or directory` };
  }

  listChildren(dir: string): string[] {
    const pref = dir === "/" ? "/" : dir + "/";
    const names = new Set<string>();
    for (const f of this.files.keys()) {
      if (f.startsWith(pref)) names.add(f.slice(pref.length).split("/")[0]);
    }
    for (const d of this.dirs) {
      if (d !== dir && d.startsWith(pref)) names.add(d.slice(pref.length).split("/")[0]);
    }
    return Array.from(names).sort();
  }

  listWorkspaceEntries(root = "/workspace"): FsEntry[] {
    const pref = root === "/" ? "/" : root + "/";
    const out: FsEntry[] = [];
    for (const d of Array.from(this.dirs).sort()) {
      if (d.startsWith(pref)) out.push({ path: d, type: "dir", size: 0 });
    }
    for (const [k, v] of Array.from(this.files.entries()).sort()) {
      if (k.startsWith(pref)) out.push({ path: k, type: "file", size: v.length });
    }
    return out;
  }

  snapshot(): Record<string, string> {
    const obj: Record<string, string> = {};
    for (const [k, v] of this.files.entries()) obj[k] = v;
    return obj;
  }

  applyOps(ops: FsOp[]): void {
    for (const op of ops || []) {
      if (!op || !op.path) continue;
      if (op.op === "write") this.writeFile(this.normalize(op.path, "/workspace"), String(op.content ?? ""));
      else if (op.op === "mkdir") this.mkdir(this.normalize(op.path, "/workspace"));
      else if (op.op === "delete") this.deletePath(this.normalize(op.path, "/workspace"), true);
    }
  }
}

function expandVars(input: string, env: Record<string, string>): string {
  return input
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, k) => env[k] ?? "")
    .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, k) => env[k] ?? "");
}

function tokenizeSegment(seg: string, env: Record<string, string>): string[] {
  const tokens: string[] = [];
  let cur = "";
  let inTok = false;
  let i = 0;
  while (i < seg.length) {
    const ch = seg[i];
    if (ch === "'" ) {
      inTok = true;
      i++;
      while (i < seg.length && seg[i] !== "'") cur += seg[i++];
      i++;
    } else if (ch === '"') {
      inTok = true;
      i++;
      let buf = "";
      while (i < seg.length && seg[i] !== '"') {
        if (seg[i] === "\\" && i + 1 < seg.length && ['"', "\\", "$", "n", "t"].includes(seg[i + 1])) {
          const nxt = seg[i + 1];
          buf += nxt === "n" ? "\n" : nxt === "t" ? "\t" : nxt;
          i += 2;
        } else {
          buf += seg[i++];
        }
      }
      i++;
      cur += expandVars(buf, env);
    } else if (ch === "\\" && i + 1 < seg.length) {
      inTok = true;
      cur += seg[i + 1];
      i += 2;
    } else if (/\s/.test(ch)) {
      if (inTok) {
        tokens.push(cur);
        cur = "";
        inTok = false;
      }
      i++;
    } else if (ch === ">" || ch === "<" || ch === "|") {
      if (inTok) {
        tokens.push(cur);
        cur = "";
        inTok = false;
      }
      if (ch === ">" && seg[i + 1] === ">") {
        tokens.push(">>");
        i += 2;
      } else {
        tokens.push(ch);
        i++;
      }
    } else {
      inTok = true;
      if (ch === "$") {
        const rest = seg.slice(i);
        const m = rest.match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)\}|^\$([A-Za-z_][A-Za-z0-9_]*)/);
        if (m) {
          cur += env[m[1] || m[2]] ?? "";
          i += m[0].length;
          continue;
        }
      }
      cur += ch;
      i++;
    }
  }
  if (inTok) tokens.push(cur);
  return tokens;
}

function splitChain(cmd: string): Array<{ text: string; op: "start" | "&&" | "||" | ";" }> {
  const out: Array<{ text: string; op: "start" | "&&" | "||" | ";" }> = [];
  let buf = "";
  let q: "'" | '"' | null = null;
  let op: "start" | "&&" | "||" | ";" = "start";
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (q) {
      buf += ch;
      if (ch === q && cmd[i - 1] !== "\\") q = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      q = ch;
      buf += ch;
      continue;
    }
    if (ch === "#") {
      if (i === 0 || /\s/.test(cmd[i - 1])) {
        while (i < cmd.length && cmd[i] !== "\n") i++;
        continue;
      }
    }
    if (ch === "&" && cmd[i + 1] === "&") {
      if (buf.trim()) out.push({ text: buf.trim(), op });
      buf = "";
      op = "&&";
      i++;
    } else if (ch === "|" && cmd[i + 1] === "|") {
      if (buf.trim()) out.push({ text: buf.trim(), op });
      buf = "";
      op = "||";
      i++;
    } else if (ch === ";" || ch === "\n") {
      if (buf.trim()) out.push({ text: buf.trim(), op });
      buf = "";
      op = ";";
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) out.push({ text: buf.trim(), op });
  return out;
}

function splitPipeline(segment: string): string[] {
  const parts: string[] = [];
  let buf = "";
  let q: "'" | '"' | null = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (q) {
      buf += ch;
      if (ch === q && segment[i - 1] !== "\\") q = null;
    } else if (ch === "'" || ch === '"') {
      q = ch;
      buf += ch;
    } else if (ch === "|") {
      parts.push(buf.trim());
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function evalJq(data: any, expr: string): any[] {
  let e = expr.trim();
  if (!e || e === ".") return [data];
  if (e === "keys") return [data && typeof data === "object" ? Object.keys(data) : []];
  if (e === "length") return [Array.isArray(data) || typeof data === "string" ? data.length : (data && typeof data === "object" ? Object.keys(data).length : 0)];
  if (e === "type") return [Array.isArray(data) ? "array" : data === null ? "null" : typeof data];

  if (e.includes("|")) {
    const [head, ...rest] = e.split("|");
    const first = evalJq(data, head);
    return first.flatMap((item) => evalJq(item, rest.join("|")));
  }
  let current: any[] = [data];
  const parts = e.replace(/^\./, "").match(/(?:\[[^\]]*\]|[^.[\]]+)/g) || [];
  for (const part of parts) {
    const next: any[] = [];
    for (const val of current) {
      if (part === "[]") {
        if (Array.isArray(val)) next.push(...val);
        else if (val && typeof val === "object") next.push(...Object.values(val));
      } else if (/^\[\d+\]$/.test(part)) {
        const idx = Number(part.slice(1, -1));
        if (Array.isArray(val) && idx < val.length) next.push(val[idx]);
      } else if (val && typeof val === "object") {
        next.push(val[part]);
      }
    }
    current = next;
  }
  return current;
}

function globMatch(name: string, pattern: string): boolean {
  const esc = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${esc}$`).test(name);
}

function expandGlobs(tokens: string[], fs: VirtualFS, cwd: string): string[] {
  const out: string[] = [];
  for (const tok of tokens) {
    if (!tok.includes("*") && !tok.includes("?")) {
      out.push(tok);
      continue;
    }
    const dirIdx = tok.lastIndexOf("/");
    const dirPart = dirIdx >= 0 ? tok.slice(0, dirIdx) || "/" : ".";
    const pat = dirIdx >= 0 ? tok.slice(dirIdx + 1) : tok;
    const absDir = fs.normalize(dirPart, cwd);
    const matches = fs.isDir(absDir)
      ? fs.listChildren(absDir).filter((n) => globMatch(n, pat)).map((n) => (dirIdx >= 0 ? `${dirPart.replace(/\/$/, "")}/${n}` : n))
      : [];
    out.push(...(matches.length ? matches : [tok]));
  }
  return out;
}

async function sha256Hex(text: string): Promise<string> {
  const enc = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class BrowserShell {
  fs = new VirtualFS();
  cwd = "/workspace";
  env: Record<string, string> = {
    USER: "user",
    HOME: "/home/user",
    SHELL: "/bin/nxsh",
    TERM: "xterm-256color",
    LANG: "C.UTF-8",
    PWD: "/workspace"
  };
  history: string[] = [];
  autoPackages = true;
  private lastImages: Array<{ name: string; dataUrl: string }> = [];
  private runtimeRunner: ((req: RuntimeBridgeRequest) => Promise<RuntimeBridgeResult>) | null = null;

  setRuntimeRunner(fn: (req: RuntimeBridgeRequest) => Promise<RuntimeBridgeResult>): void {
    this.runtimeRunner = fn;
  }

  async init(): Promise<void> {
    await this.fs.init();
  }

  private extractHeredoc(raw: string): { command: string; stdin: string | null } {
    const m = raw.match(/<<-?\s*(['"]?)([A-Za-z0-9_]+)\1\s*([^\n]*)\n([\s\S]*)$/);
    if (!m) return { command: raw, stdin: null };
    const delim = m[2];
    const bodyLines = m[4].split("\n");
    const endIdx = bodyLines.findIndex((l) => l.trim() === delim);
    if (endIdx < 0) return { command: raw, stdin: null };
    const stdin = bodyLines.slice(0, endIdx).join("\n") + "\n";
    const before = raw.slice(0, m.index) + (m[3] ? " " + m[3] : "");
    const after = bodyLines.slice(endIdx + 1).join("\n").trim();
    return { command: after ? `${before}\n${after}` : before, stdin };
  }

  async exec(input: string): Promise<ShellResult> {
    await this.init();
    const started = Date.now();
    this.lastImages = [];
    const raw = String(input || "").trim();
    if (!raw) return { stdout: "", stderr: "", exitCode: 0, cwd: this.cwd, durationMs: 0, images: [] };
    this.history.push(raw);
    if (this.history.length > 200) this.history.shift();

    // Handle single-command heredoc cleanly: cat > file.py << 'EOF'\n...\nEOF
    const hd = this.extractHeredoc(raw);
    if (hd.stdin !== null && !hd.command.includes("\n")) {
      const r = await this.execPipeline(hd.command.trim(), hd.stdin);
      return { ...r, cwd: this.cwd, durationMs: Date.now() - started, images: this.lastImages.slice() };
    }

    const steps = splitChain(hd.stdin !== null ? hd.command : raw);
    let stdout = "";
    let stderr = "";
    let exitCode = 0;
    let shouldClear = false;
    for (let idx = 0; idx < steps.length; idx++) {
      const step = steps[idx];
      if (step.op === "&&" && exitCode !== 0) continue;
      if (step.op === "||" && exitCode === 0) continue;
      const r = await this.execPipeline(step.text, idx === 0 && hd.stdin !== null ? hd.stdin : "");
      stdout += r.stdout;
      stderr += r.stderr;
      exitCode = r.exitCode;
      if (r.clear) shouldClear = true;
    }
    this.env.PWD = this.cwd;
    return { stdout, stderr, exitCode, cwd: this.cwd, clear: shouldClear, durationMs: Date.now() - started, images: this.lastImages.slice() };
  }

  private async execPipeline(segment: string, initialStdin: string): Promise<{ stdout: string; stderr: string; exitCode: number; clear?: boolean }> {
    const stages = splitPipeline(segment);
    let pipeIn = initialStdin;
    let lastErr = "";
    let lastCode = 0;
    let clear = false;
    for (let i = 0; i < stages.length; i++) {
      const toks = tokenizeSegment(stages[i], this.env);
      if (!toks.length) continue;
      // Extract redirections
      const args: string[] = [];
      let redirOut: { path: string; append: boolean } | null = null;
      let redirIn: string | null = null;
      for (let t = 0; t < toks.length; t++) {
        if ((toks[t] === ">" || toks[t] === ">>") && toks[t + 1]) {
          redirOut = { path: this.fs.normalize(toks[t + 1], this.cwd), append: toks[t] === ">>" };
          t++;
        } else if (toks[t] === "<" && toks[t + 1]) {
          redirIn = this.fs.normalize(toks[t + 1], this.cwd);
          t++;
        } else {
          args.push(toks[t]);
        }
      }
      if (!args.length) continue;
      let stdin = pipeIn;
      if (redirIn) {
        const fc = this.fs.readFile(redirIn);
        if (fc === null) return { stdout: "", stderr: `${redirIn}: No such file or directory\n`, exitCode: 1 };
        stdin = fc;
      }
      const cmd = args[0];
      const expandedArgs = expandGlobs(args.slice(1), this.fs, this.cwd);
      const r = await this.runBuiltin(cmd, expandedArgs, stdin);
      if (r.clear) clear = true;
      lastErr += r.stderr;
      lastCode = r.exitCode;
      if (redirOut) {
        const prev = redirOut.append ? (this.fs.readFile(redirOut.path) ?? "") : "";
        this.fs.writeFile(redirOut.path, prev + r.stdout);
        pipeIn = "";
      } else {
        pipeIn = r.stdout;
      }
    }
    return { stdout: pipeIn, stderr: lastErr, exitCode: lastCode, clear };
  }

  private async runBuiltin(cmd: string, args: string[], stdin: string): Promise<{ stdout: string; stderr: string; exitCode: number; clear?: boolean }> {
    const out = (s: string) => ({ stdout: s, stderr: "", exitCode: 0 });
    const err = (s: string, code = 1) => ({ stdout: "", stderr: s.endsWith("\n") ? s : s + "\n", exitCode: code });
    const norm = (p: string) => this.fs.normalize(p, this.cwd);

    // Inline VAR=value assignment
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(cmd) && !args.length) {
      const idx = cmd.indexOf("=");
      this.env[cmd.slice(0, idx)] = cmd.slice(idx + 1);
      return out("");
    }

    switch (cmd) {
      case "clear": return { stdout: "", stderr: "", exitCode: 0, clear: true };
      case "true": return out("");
      case "false": return { stdout: "", stderr: "", exitCode: 1 };
      case "pwd": return out(this.cwd + "\n");
      case "whoami": return out("user\n");
      case "hostname": return out("nexus-browser\n");
      case "uname": return out(args.includes("-a") ? "Linux nexus-browser 6.8.0-wasm wasm32 NEXUS-Free-Shell\n" : "Linux\n");
      case "date": return out(new Date().toString() + "\n");
      case "sleep": {
        const sec = Math.min(Math.max(Number(args[0]) || 0, 0), 5);
        await new Promise((r) => setTimeout(r, sec * 1000));
        return out("");
      }
      case "env": return out(Object.entries(this.env).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
      case "export": {
        for (const a of args) {
          const eq = a.indexOf("=");
          if (eq > 0) this.env[a.slice(0, eq)] = a.slice(eq + 1);
        }
        return out("");
      }
      case "unset": {
        for (const a of args) delete this.env[a];
        return out("");
      }
      case "echo": {
        let noNl = false;
        let esc = false;
        const rest: string[] = [];
        for (const a of args) {
          if (rest.length === 0 && (a === "-n" || a === "-e" || a === "-ne" || a === "-en")) {
            if (a.includes("n")) noNl = true;
            if (a.includes("e")) esc = true;
          } else rest.push(a);
        }
        let s = rest.join(" ");
        if (esc) s = s.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\\\/g, "\\");
        return out(noNl ? s : s + "\n");
      }
      case "printf": {
        const fmt = args[0] || "";
        return out(fmt.replace(/\\n/g, "\n").replace(/\\t/g, "\t"));
      }
      case "history":
        return out(this.history.map((h, i) => `${String(i + 1).padStart(4)}  ${h}`).join("\n") + "\n");
      case "which": {
        const known = ["ls","cd","pwd","cat","echo","printf","touch","mkdir","rm","cp","mv","tee","head","tail","wc","grep","find","sort","uniq","cut","tr","sed","awk","jq","diff","stat","tree","base64","sha256sum","date","env","export","unset","which","whoami","hostname","uname","clear","history","node","js","python3","python","pip","curl","git","help"];
        const lines = args.map((a) => known.includes(a) ? `/usr/bin/${a}` : `${a} not found`);
        return { stdout: lines.filter((l) => l.startsWith("/")).join("\n") + (lines.some((l) => l.startsWith("/")) ? "\n" : ""), stderr: lines.filter((l) => !l.startsWith("/")).join("\n") + (lines.some((l) => !l.startsWith("/")) ? "\n" : ""), exitCode: args.every((a) => known.includes(a)) ? 0 : 1 };
      }
      case "help":
        return out(`NEXUS Free Browser Shell (₹0 forever · persistent IndexedDB /workspace)
Commands: ls, cd, pwd, cat (incl. heredoc), echo, printf, touch, mkdir, rm, cp, mv, tee,
  head, tail, wc, grep, find, sort, uniq, cut, tr, sed, awk, jq, diff, stat, tree,
  base64, sha256sum, date, env, export, unset, which, whoami, uname, clear, history,
  node / js (sandboxed JS + fs), python3 / python (Pyodide CPython 3.12 WASM), pip install
Note: Pipes (|), redirects (>, >>, <), chaining (&&, ||, ;) and $VARS work natively.
For git clone, npm install, ffmpeg, docker, or raw TCP: toggle Cloud Linux in the top bar.\n`);

      case "cd": {
        const target = norm(args[0] || "~");
        if (!this.fs.isDir(target)) return err(`cd: ${args[0]}: No such directory`);
        this.cwd = target;
        this.env.PWD = target;
        return out("");
      }
      case "ls": {
        let showAll = false;
        let longFmt = false;
        const targets: string[] = [];
        for (const a of args) {
          if (a.startsWith("-") && a.length > 1) {
            if (a.includes("a")) showAll = true;
            if (a.includes("l")) longFmt = true;
          } else targets.push(a);
        }
        const list = targets.length ? targets : [this.cwd];
        const blocks: string[] = [];
        for (const t of list) {
          const p = norm(t);
          if (!this.fs.exists(p)) return err(`ls: cannot access '${t}': No such file or directory`, 2);
          if (this.fs.isFile(p)) {
            const name = p.split("/").pop() || p;
            const sz = (this.fs.readFile(p) || "").length;
            blocks.push(longFmt ? `-rw-r--r--  1 user user ${String(sz).padStart(7)} ${name}` : name);
            continue;
          }
          const items = this.fs.listChildren(p).filter((n) => showAll || !n.startsWith("."));
          if (longFmt) {
            const rows = items.map((n) => {
              const full = (p === "/" ? "" : p) + "/" + n;
              const isD = this.fs.isDir(full);
              const sz = isD ? 0 : (this.fs.readFile(full) || "").length;
              return `${isD ? "drwxr-xr-x" : "-rw-r--r--"}  1 user user ${String(sz).padStart(7)} ${n}${isD ? "/" : ""}`;
            });
            blocks.push((list.length > 1 ? `${t}:\n` : "") + rows.join("\n"));
          } else {
            const formatted = items.map((n) => this.fs.isDir((p === "/" ? "" : p) + "/" + n) ? n + "/" : n);
            blocks.push((list.length > 1 ? `${t}:\n` : "") + formatted.join("  "));
          }
        }
        const txt = blocks.filter(Boolean).join("\n");
        return out(txt ? txt + "\n" : "");
      }
      case "tree": {
        const root = norm(args[0] || this.cwd);
        if (!this.fs.isDir(root)) return err(`tree: ${args[0]}: Not a directory`);
        const lines: string[] = [root];
        const walk = (d: string, prefix: string) => {
          const kids = this.fs.listChildren(d);
          kids.forEach((k, i) => {
            const last = i === kids.length - 1;
            const full = (d === "/" ? "" : d) + "/" + k;
            const isD = this.fs.isDir(full);
            lines.push(`${prefix}${last ? "└── " : "├── "}${k}${isD ? "/" : ""}`);
            if (isD) walk(full, prefix + (last ? "    " : "│   "));
          });
        };
        walk(root, "");
        return out(lines.join("\n") + "\n");
      }
      case "mkdir": {
        const paths = args.filter((a) => !a.startsWith("-"));
        if (!paths.length) return err("mkdir: missing operand");
        for (const p of paths) this.fs.mkdir(norm(p));
        return out("");
      }
      case "touch": {
        const paths = args.filter((a) => !a.startsWith("-"));
        for (const p of paths) {
          const np = norm(p);
          if (!this.fs.exists(np)) this.fs.writeFile(np, "");
        }
        return out("");
      }
      case "rm": {
        const rec = args.some((a) => a.startsWith("-") && (a.includes("r") || a.includes("R")));
        const force = args.some((a) => a.startsWith("-") && a.includes("f"));
        const paths = args.filter((a) => !a.startsWith("-"));
        if (!paths.length) return err("rm: missing operand");
        for (const p of paths) {
          const r = this.fs.deletePath(norm(p), rec);
          if (!r.ok && !force) return err(r.error || "rm failed");
        }
        return out("");
      }
      case "cp": {
        const rec = args.some((a) => a.startsWith("-") && a.includes("r"));
        const paths = args.filter((a) => !a.startsWith("-"));
        if (paths.length < 2) return err("cp: missing file operand");
        const src = norm(paths[0]);
        let dst = norm(paths[1]);
        if (this.fs.isFile(src)) {
          if (this.fs.isDir(dst)) dst = (dst === "/" ? "" : dst) + "/" + src.split("/").pop();
          this.fs.writeFile(dst, this.fs.readFile(src) || "");
          return out("");
        }
        if (this.fs.isDir(src) && rec) {
          const pref = src + "/";
          for (const [k, v] of Array.from(this.fs.files.entries())) {
            if (k.startsWith(pref)) this.fs.writeFile(dst + "/" + k.slice(pref.length), v);
          }
          return out("");
        }
        return err(`cp: cannot copy '${paths[0]}'`);
      }
      case "mv": {
        const paths = args.filter((a) => !a.startsWith("-"));
        if (paths.length < 2) return err("mv: missing file operand");
        const src = norm(paths[0]);
        let dst = norm(paths[1]);
        if (this.fs.isFile(src)) {
          if (this.fs.isDir(dst)) dst = (dst === "/" ? "" : dst) + "/" + src.split("/").pop();
          this.fs.writeFile(dst, this.fs.readFile(src) || "");
          this.fs.deletePath(src, false);
          return out("");
        }
        if (this.fs.isDir(src)) {
          const pref = src + "/";
          for (const [k, v] of Array.from(this.fs.files.entries())) {
            if (k.startsWith(pref)) this.fs.writeFile(dst + "/" + k.slice(pref.length), v);
          }
          this.fs.deletePath(src, true);
          return out("");
        }
        return err(`mv: cannot stat '${paths[0]}': No such file or directory`);
      }
      case "cat": {
        const numbered = args.includes("-n");
        const files = args.filter((a) => a !== "-n");
        let combined = "";
        if (!files.length) combined = stdin;
        else {
          for (const f of files) {
            const np = norm(f);
            const c = this.fs.readFile(np);
            if (c === null) return err(`cat: ${f}: No such file or directory`);
            combined += c;
          }
        }
        if (numbered) {
          const lines = combined.replace(/\n$/, "").split("\n");
          return out(lines.map((l, i) => `${String(i + 1).padStart(5)}\t${l}`).join("\n") + "\n");
        }
        return out(combined);
      }
      case "tee": {
        const append = args.includes("-a");
        const files = args.filter((a) => !a.startsWith("-"));
        for (const f of files) {
          const np = norm(f);
          const prev = append ? (this.fs.readFile(np) || "") : "";
          this.fs.writeFile(np, prev + stdin);
        }
        return out(stdin);
      }
      case "head":
      case "tail": {
        let n = 10;
        const files: string[] = [];
        for (let i = 0; i < args.length; i++) {
          if (args[i] === "-n" && args[i + 1]) { n = Number(args[++i]) || 10; }
          else if (/^-\d+$/.test(args[i])) n = Number(args[i].slice(1)) || 10;
          else files.push(args[i]);
        }
        let text = stdin;
        if (files.length) {
          const c = this.fs.readFile(norm(files[0]));
          if (c === null) return err(`${cmd}: ${files[0]}: No such file`);
          text = c;
        }
        const lines = text.replace(/\n$/, "").split("\n");
        const slice = cmd === "head" ? lines.slice(0, n) : lines.slice(-n);
        return out(slice.join("\n") + (slice.length ? "\n" : ""));
      }
      case "wc": {
        const flags = args.filter((a) => a.startsWith("-")).join("");
        const files = args.filter((a) => !a.startsWith("-"));
        const text = files.length ? (this.fs.readFile(norm(files[0])) ?? "") : stdin;
        if (files.length && !this.fs.isFile(norm(files[0]))) return err(`wc: ${files[0]}: No such file`);
        const lc = text ? (text.match(/\n/g) || []).length : 0;
        const wcCount = text.trim() ? text.trim().split(/\s+/).length : 0;
        const bc = text.length;
        if (flags.includes("l")) return out(`${lc}\n`);
        if (flags.includes("w")) return out(`${wcCount}\n`);
        if (flags.includes("c")) return out(`${bc}\n`);
        return out(`${lc} ${wcCount} ${bc}${files[0] ? " " + files[0] : ""}\n`);
      }
      case "grep": {
        let icase = false, invert = false, lineNum = false, rec = false, countOnly = false;
        const rest: string[] = [];
        for (const a of args) {
          if (a.startsWith("-") && a.length > 1 && rest.length === 0) {
            if (a.includes("i")) icase = true;
            if (a.includes("v")) invert = true;
            if (a.includes("n")) lineNum = true;
            if (a.includes("r") || a.includes("R")) rec = true;
            if (a.includes("c")) countOnly = true;
          } else rest.push(a);
        }
        const pattern = rest[0];
        if (!pattern) return err("grep: missing pattern", 2);
        let re: RegExp;
        try { re = new RegExp(pattern, icase ? "i" : ""); } catch { return err("grep: invalid regex", 2); }
        const targets = rest.slice(1);
        const filesToScan: Array<{ label: string; text: string }> = [];
        if (!targets.length) filesToScan.push({ label: "", text: stdin });
        else {
          for (const t of targets) {
            const np = norm(t);
            if (this.fs.isFile(np)) filesToScan.push({ label: targets.length > 1 || rec ? t : "", text: this.fs.readFile(np) || "" });
            else if (this.fs.isDir(np) && rec) {
              const pref = np === "/" ? "/" : np + "/";
              for (const [k, v] of this.fs.files.entries()) {
                if (k.startsWith(pref)) filesToScan.push({ label: k, text: v });
              }
            }
          }
        }
        const hits: string[] = [];
        for (const f of filesToScan) {
          const lines = f.text.replace(/\n$/, "").split("\n");
          let cnt = 0;
          lines.forEach((line, idx) => {
            const m = re.test(line);
            if (m !== invert) {
              cnt++;
              if (!countOnly) hits.push(`${f.label ? f.label + ":" : ""}${lineNum ? (idx + 1) + ":" : ""}${line}`);
            }
          });
          if (countOnly) hits.push(`${f.label ? f.label + ":" : ""}${cnt}`);
        }
        return { stdout: hits.length ? hits.join("\n") + "\n" : "", stderr: "", exitCode: hits.length ? 0 : 1 };
      }
      case "find": {
        const root = norm(args[0] && !args[0].startsWith("-") ? args[0] : this.cwd);
        let namePat: string | null = null;
        let typeFilter: string | null = null;
        for (let i = 0; i < args.length; i++) {
          if (args[i] === "-name" && args[i + 1]) namePat = args[++i];
          if (args[i] === "-type" && args[i + 1]) typeFilter = args[++i];
        }
        const res: string[] = [];
        for (const ent of this.fs.listWorkspaceEntries(root)) {
          if (typeFilter === "f" && ent.type !== "file") continue;
          if (typeFilter === "d" && ent.type !== "dir") continue;
          const base = ent.path.split("/").pop() || "";
          if (namePat && !globMatch(base, namePat)) continue;
          res.push(ent.path);
        }
        return out(res.length ? res.join("\n") + "\n" : "");
      }
      case "sort": {
        const rev = args.includes("-r");
        const num = args.includes("-n");
        const uniq = args.includes("-u");
        const files = args.filter((a) => !a.startsWith("-"));
        const text = files.length ? (this.fs.readFile(norm(files[0])) ?? "") : stdin;
        let lines = text.replace(/\n$/, "").split("\n").filter((l) => l.length > 0 || text.trim().length > 0);
        lines.sort((a, b) => num ? (parseFloat(a) || 0) - (parseFloat(b) || 0) : a.localeCompare(b));
        if (rev) lines.reverse();
        if (uniq) lines = Array.from(new Set(lines));
        return out(lines.length ? lines.join("\n") + "\n" : "");
      }
      case "uniq": {
        const count = args.includes("-c");
        const files = args.filter((a) => !a.startsWith("-"));
        const text = files.length ? (this.fs.readFile(norm(files[0])) ?? "") : stdin;
        const lines = text.replace(/\n$/, "").split("\n");
        const res: string[] = [];
        for (let i = 0; i < lines.length; i++) {
          let c = 1;
          while (i + 1 < lines.length && lines[i + 1] === lines[i]) { c++; i++; }
          res.push(count ? `${String(c).padStart(4)} ${lines[i]}` : lines[i]);
        }
        return out(res.join("\n") + "\n");
      }
      case "cut": {
        let delim = "\t";
        let fields = "1";
        const files: string[] = [];
        for (let i = 0; i < args.length; i++) {
          if (args[i] === "-d" && args[i + 1]) delim = args[++i];
          else if (args[i] === "-f" && args[i + 1]) fields = args[++i];
          else if (!args[i].startsWith("-")) files.push(args[i]);
        }
        const idxs = fields.split(",").map((x) => Number(x) - 1).filter((n) => n >= 0);
        const text = files.length ? (this.fs.readFile(norm(files[0])) ?? "") : stdin;
        const lines = text.replace(/\n$/, "").split("\n").map((l) => {
          const cols = l.split(delim);
          return idxs.map((idx) => cols[idx] ?? "").join(delim);
        });
        return out(lines.join("\n") + "\n");
      }
      case "tr": {
        const a = args[0] || "";
        const b = args[1] || "";
        if (!a) return err("tr: missing operand");
        let s = stdin;
        if (a === "-d" && b) return out(s.replace(new RegExp(`[${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}]`, "g"), ""));
        for (let i = 0; i < a.length; i++) s = s.split(a[i]).join(b[i] ?? b[b.length - 1] ?? "");
        return out(s);
      }
      case "sed": {
        const expr = args[0] || "";
        const m = expr.match(/^s(.)(.+?)\1(.*?)\1([gi]*)$/);
        if (!m) return err("sed: supported format s/find/replace/g");
        const text = args[1] ? (this.fs.readFile(norm(args[1])) ?? "") : stdin;
        const re = new RegExp(m[2], m[4] || "");
        return out(text.replace(re, m[3]));
      }
      case "awk": {
        const prog = args[0] || "";
        const text = args[1] ? (this.fs.readFile(norm(args[1])) ?? "") : stdin;
        const m = prog.match(/\{print\s+([^}]+)\}/);
        if (!m) return err("awk: basic '{print $1, $2}' supported; use python3 for complex scripts");
        const exprs = m[1].split(",").map((x) => x.trim());
        const rows = text.replace(/\n$/, "").split("\n").map((line, i) => {
          const cols = line.trim().split(/\s+/);
          return exprs.map((ex) => {
            if (ex === "$0") return line;
            if (ex === "NR") return String(i + 1);
            if (ex === "NF") return String(cols.length);
            const fm = ex.match(/^\$(\d+)$/);
            return fm ? (cols[Number(fm[1]) - 1] ?? "") : ex.replace(/^["']|["']$/g, "");
          }).join(" ");
        });
        return out(rows.join("\n") + "\n");
      }
      case "jq": {
        const rawOut = args.includes("-r");
        const rest = args.filter((a) => a !== "-r");
        const expr = rest[0] || ".";
        const file = rest[1];
        const text = file ? (this.fs.readFile(norm(file)) ?? "") : stdin;
        if (file && !this.fs.isFile(norm(file))) return err(`jq: ${file}: No such file`);
        let parsed: any;
        try { parsed = JSON.parse(text); } catch { return err("jq: invalid JSON input"); }
        const vals = evalJq(parsed, expr);
        const lines = vals.map((v) => rawOut && typeof v === "string" ? v : JSON.stringify(v, null, 2));
        return out(lines.join("\n") + "\n");
      }
      case "stat": {
        const p = norm(args[0] || "");
        if (!this.fs.exists(p)) return err(`stat: '${args[0]}': No such file`);
        const isD = this.fs.isDir(p);
        const sz = isD ? 0 : (this.fs.readFile(p) || "").length;
        return out(`  File: ${p}\n  Type: ${isD ? "directory" : "regular file"}\n  Size: ${sz} bytes\n`);
      }
      case "diff": {
        if (args.length < 2) return err("diff: missing operand");
        const a = (this.fs.readFile(norm(args[0])) ?? "").split("\n");
        const b = (this.fs.readFile(norm(args[1])) ?? "").split("\n");
        const outL: string[] = [];
        const max = Math.max(a.length, b.length);
        for (let i = 0; i < max; i++) {
          if (a[i] !== b[i]) {
            if (a[i] !== undefined) outL.push(`- ${a[i]}`);
            if (b[i] !== undefined) outL.push(`+ ${b[i]}`);
          }
        }
        return { stdout: outL.length ? outL.join("\n") + "\n" : "", stderr: "", exitCode: outL.length ? 1 : 0 };
      }
      case "base64": {
        const dec = args.includes("-d");
        const file = args.find((a) => !a.startsWith("-"));
        const text = file ? (this.fs.readFile(norm(file)) ?? "") : stdin;
        try { return out((dec ? atob(text.trim()) : btoa(text)) + "\n"); } catch { return err("base64: invalid input"); }
      }
      case "sha256sum": {
        const file = args[0];
        const text = file ? (this.fs.readFile(norm(file)) ?? "") : stdin;
        return out(`${await sha256Hex(text)}  ${file || "-"}\n`);
      }
      case "curl": {
        const url = args.find((a) => /^https?:\/\//i.test(a));
        if (!url) return err("curl: supply an https:// URL (or switch to Cloud Linux for full curl flags)");
        try {
          const res = await fetch(url);
          const body = await res.text();
          return { stdout: body.slice(0, 60000), stderr: res.ok ? "" : `HTTP ${res.status}\n`, exitCode: res.ok ? 0 : 22 };
        } catch (e: any) {
          return err(`curl: browser CORS blocked or offline (${e?.message || "fetch failed"}). Switch to Cloud Linux for unrestricted curl.`);
        }
      }
      case "git":
        return err("git requires native Linux filesystem. Toggle Cloud Linux in the top bar (Modal $30/mo free credits, Oracle Free, or Termux).");

      case "node":
      case "js": {
        if (!this.runtimeRunner) return err("JS runtime iframe is still initializing — retry in a moment.");
        let code = "";
        let filename = "eval.js";
        let scriptArgs: string[] = [];
        let printReturn = false;
        if (args[0] === "-e" || args[0] === "-p") {
          code = args[1] || "";
          printReturn = args[0] === "-p";
          scriptArgs = args.slice(2);
        } else if (args[0]) {
          const fp = norm(args[0]);
          const content = this.fs.readFile(fp);
          if (content === null) return err(`node: cannot find module '${args[0]}'`);
          code = content;
          filename = fp;
          scriptArgs = args.slice(1);
        } else if (stdin.trim()) {
          code = stdin;
        } else {
          return err("Usage: node -e \"console.log(1+1)\" or node script.js");
        }
        const r = await this.runtimeRunner({
          type: "nx_rt_run_js",
          code,
          args: scriptArgs,
          cwd: this.cwd,
          filename,
          env: this.env,
          files: this.fs.snapshot(),
          printReturn
        });
        this.fs.applyOps(r.fsOps);
        return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode };
      }

      case "python3":
      case "python": {
        if (!this.runtimeRunner) return err("Python runtime iframe is still initializing — retry in a moment.");
        let code = "";
        let filename = "<stdin>";
        let scriptArgs: string[] = [];
        if (args[0] === "-c") {
          code = args[1] || "";
          scriptArgs = args.slice(2);
        } else if (args[0] === "--version" || args[0] === "-V") {
          return out("Python 3.12 (Pyodide WebAssembly)\n");
        } else if (args[0]) {
          const fp = norm(args[0]);
          const content = this.fs.readFile(fp);
          if (content === null) return err(`python3: can't open file '${args[0]}': No such file or directory`, 2);
          code = content;
          filename = fp;
          scriptArgs = args.slice(1);
        } else if (stdin.trim()) {
          code = stdin;
        } else {
          return err("Usage: python3 -c \"print(2+2)\" or python3 script.py");
        }
        const r = await this.runtimeRunner({
          type: "nx_rt_run_py",
          code,
          args: scriptArgs,
          cwd: this.cwd,
          stdin,
          filename,
          files: this.fs.snapshot(),
          autoPackages: this.autoPackages
        });
        this.fs.applyOps(r.fsOps);
        if (r.images?.length) this.lastImages.push(...r.images);
        return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode };
      }

      case "pip":
      case "pip3": {
        if (args[0] === "install" && args[1]) {
          if (!this.runtimeRunner) return err("Python runtime not ready.");
          const pkg = args.slice(1).find((a) => !a.startsWith("-"));
          if (!pkg) return err("pip install: package name required");
          const r = await this.runtimeRunner({
            type: "nx_rt_run_py",
            code: "",
            cwd: this.cwd,
            files: this.fs.snapshot(),
            pipPackage: pkg
          });
          return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode };
        }
        return err("Browser mode supports `pip install <pure-python-pkg>` via Pyodide micropip. Switch to Cloud Linux for native wheels.");
      }

      default:
        return err(`${cmd}: command not found in Browser Shell (type 'help' or switch to Cloud Linux)`, 127);
    }
  }
}

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Info,
  Lightbulb,
  PanelRightOpen,
  Loader2,
  Play,
  Save,
  ShieldAlert,
  Sparkles,
  Terminal,
  WrapText
} from "lucide-react";
import { copyText, extractArtifactFromCode } from "../lib/api";
import { execTerminalCommand, sharedBrowserShell } from "../lib/terminalBridge";
import type { ArtifactPayload, SourceItem, ToastFn } from "../lib/types";

interface Props {
  text: string;
  serif?: boolean;
  sources?: SourceItem[];
  sessionId?: string;
  onOpenArtifact?: (art: ArtifactPayload) => void;
  onFixError?: (prompt: string) => void;
  onWorkspaceChanged?: () => void;
  toast?: ToastFn;
}

function safeHref(raw: string): string {
  const s = raw.trim();
  if (/^(https?:|mailto:|\/)/i.test(s)) return s;
  return "#";
}

function domainOf(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function shortDomain(host: string): string {
  if (!host) return "";
  const parts = host.split(".");
  if (parts.length >= 2) {
    const core = parts[parts.length - 2];
    if (core.length <= 14) return host.length <= 18 ? host : core;
    return core.slice(0, 14) + "…";
  }
  return host.slice(0, 16);
}

function stripDuplicateTrailingSources(text: string, sources?: SourceItem[]): string {
  if (!sources || !sources.length) return text;
  return text
    .replace(
      /\n{1,2}(?:#{1,4}\s*|\*\*)?Sources:?(?:\*\*)?\s*\n(?:\s*(?:\[\d+\]|[-*]\s*\[\d+\])[^\n]*(?:\n|$)){1,12}\s*$/i,
      ""
    )
    .trimEnd();
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Lightweight Zero-Dependency Syntax Highlighter (100% React nodes, XSS-safe)
 * ═══════════════════════════════════════════════════════════════════════════ */

const LANG_ALIASES: Record<string, string> = {
  js: "js", javascript: "js", jsx: "js", mjs: "js", cjs: "js",
  ts: "ts", typescript: "ts", tsx: "ts",
  py: "py", python: "py",
  sh: "sh", bash: "sh", zsh: "sh", shell: "sh",
  json: "json", jsonc: "json",
  html: "html", xml: "html", svg: "html",
  css: "css", scss: "css",
  sql: "sql",
  kt: "kt", kotlin: "kt", java: "kt",
  go: "go", golang: "go",
  rs: "rs", rust: "rs",
  c: "c", cpp: "c", "c++": "c", h: "c", cs: "c", csharp: "c"
};

const KEYWORDS: Record<string, Set<string>> = {
  js: new Set([
    "async", "await", "break", "case", "catch", "class", "const", "continue",
    "default", "delete", "do", "else", "export", "extends", "false", "finally",
    "for", "from", "function", "if", "import", "in", "instanceof", "let", "new",
    "null", "of", "return", "static", "super", "switch", "this", "throw", "true",
    "try", "typeof", "undefined", "var", "void", "while", "yield"
  ]),
  ts: new Set([
    "abstract", "as", "async", "await", "break", "case", "catch", "class", "const",
    "continue", "declare", "default", "delete", "do", "else", "enum", "export",
    "extends", "false", "finally", "for", "from", "function", "if", "implements",
    "import", "in", "infer", "instanceof", "interface", "is", "keyof", "let",
    "module", "namespace", "never", "new", "null", "of", "override", "private",
    "protected", "public", "readonly", "return", "satisfies", "static", "super",
    "switch", "this", "throw", "true", "try", "type", "typeof", "undefined",
    "unknown", "var", "void", "while", "yield"
  ]),
  py: new Set([
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
    "del", "elif", "else", "except", "False", "finally", "for", "from", "global",
    "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass",
    "raise", "return", "True", "try", "while", "with", "yield", "match", "case"
  ]),
  sh: new Set([
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while",
    "until", "case", "esac", "function", "return", "local", "export", "set",
    "unset", "readonly", "echo", "printf", "cd", "exit", "source", "true", "false"
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "ON",
    "GROUP", "BY", "ORDER", "ASC", "DESC", "LIMIT", "OFFSET", "INSERT", "INTO",
    "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "INDEX", "VIEW",
    "ALTER", "DROP", "AS", "AND", "OR", "NOT", "IN", "IS", "NULL", "CASE",
    "WHEN", "THEN", "ELSE", "END", "DISTINCT", "HAVING", "UNION", "ALL", "WITH"
  ]),
  kt: new Set([
    "abstract", "as", "break", "by", "catch", "class", "companion", "const",
    "constructor", "continue", "data", "do", "else", "enum", "false", "final",
    "finally", "for", "fun", "if", "implements", "import", "in", "init",
    "interface", "internal", "is", "lateinit", "new", "null", "object", "open",
    "override", "package", "private", "protected", "public", "return", "sealed",
    "static", "super", "suspend", "this", "throw", "true", "try", "val", "var",
    "void", "when", "while"
  ]),
  go: new Set([
    "break", "case", "chan", "const", "continue", "default", "defer", "else",
    "fallthrough", "false", "for", "func", "go", "goto", "if", "import",
    "interface", "map", "nil", "package", "range", "return", "select", "struct",
    "switch", "true", "type", "var"
  ]),
  rs: new Set([
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else",
    "enum", "extern", "false", "fn", "for", "if", "impl", "in", "let", "loop",
    "match", "mod", "move", "mut", "pub", "ref", "return", "self", "Self",
    "static", "struct", "super", "trait", "true", "type", "unsafe", "use",
    "where", "while"
  ]),
  c: new Set([
    "auto", "bool", "break", "case", "catch", "char", "class", "const",
    "constexpr", "continue", "default", "delete", "do", "double", "else", "enum",
    "extern", "false", "float", "for", "if", "include", "inline", "int", "long",
    "namespace", "new", "nullptr", "NULL", "private", "protected", "public",
    "return", "short", "signed", "sizeof", "static", "struct", "switch",
    "template", "this", "throw", "true", "try", "typedef", "typename", "union",
    "unsigned", "using", "virtual", "void", "volatile", "while"
  ])
};

function highlightCode(code: string, rawLang: string): React.ReactNode[] {
  const norm = LANG_ALIASES[(rawLang || "").toLowerCase().trim()];
  if (!norm || code.length > 40000) return [code];

  if (norm === "json") {
    const out: React.ReactNode[] = [];
    const re = /("(?:\\.|[^"\\])*")(\s*:)?|(\b(?:true|false|null)\b)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let k = 0;
    while ((m = re.exec(code)) !== null) {
      if (m.index > last) out.push(code.slice(last, m.index));
      if (m[1]) {
        out.push(<span key={k++} className={m[2] ? "tok-prop" : "tok-str"}>{m[1]}</span>);
        if (m[2]) out.push(m[2]);
      } else if (m[3]) {
        out.push(<span key={k++} className="tok-kw">{m[3]}</span>);
      } else if (m[4]) {
        out.push(<span key={k++} className="tok-num">{m[4]}</span>);
      }
      last = m.index + m[0].length;
    }
    if (last < code.length) out.push(code.slice(last));
    return out;
  }

  if (norm === "html") {
    const out: React.ReactNode[] = [];
    const re = /(<!--[\s\S]*?-->)|(<\/?[a-zA-Z][\w:-]*)|(\s+[a-zA-Z_:][\w:.-]*)(=)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let k = 0;
    while ((m = re.exec(code)) !== null) {
      if (m.index > last) out.push(code.slice(last, m.index));
      if (m[1]) out.push(<span key={k++} className="tok-com">{m[1]}</span>);
      else if (m[2]) out.push(<span key={k++} className="tok-kw">{m[2]}</span>);
      else if (m[3]) {
        out.push(<span key={k++} className="tok-prop">{m[3]}</span>);
        out.push(m[4]);
      } else if (m[5]) out.push(<span key={k++} className="tok-str">{m[5]}</span>);
      last = m.index + m[0].length;
    }
    if (last < code.length) out.push(code.slice(last));
    return out;
  }

  if (norm === "css") {
    const out: React.ReactNode[] = [];
    const re = /(\/\*[\s\S]*?\*\/)|(@[a-zA-Z-]+)|(--[a-zA-Z0-9-]+)|([a-zA-Z-]+)(\s*:)|(#(?:[0-9a-fA-F]{3,8})\b|\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|ms|s|deg)?\b)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let k = 0;
    while ((m = re.exec(code)) !== null) {
      if (m.index > last) out.push(code.slice(last, m.index));
      if (m[1]) out.push(<span key={k++} className="tok-com">{m[1]}</span>);
      else if (m[2]) out.push(<span key={k++} className="tok-kw">{m[2]}</span>);
      else if (m[3]) out.push(<span key={k++} className="tok-type">{m[3]}</span>);
      else if (m[4]) {
        out.push(<span key={k++} className="tok-prop">{m[4]}</span>);
        out.push(m[5]);
      } else if (m[6]) out.push(<span key={k++} className="tok-num">{m[6]}</span>);
      else if (m[7]) out.push(<span key={k++} className="tok-str">{m[7]}</span>);
      last = m.index + m[0].length;
    }
    if (last < code.length) out.push(code.slice(last));
    return out;
  }

  const kwSet = KEYWORDS[norm] || KEYWORDS.js;
  const isHashComment = norm === "py" || norm === "sh";
  const isSqlComment = norm === "sql";
  const re = isHashComment
    ? /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)(\s*\()?/g
    : isSqlComment
      ? /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:''|[^'])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)(\s*\()?/g
      : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(\b[A-Za-z_]\w*\b)(\s*\()?/g;

  const out: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(code)) !== null) {
    if (m.index > last) out.push(code.slice(last, m.index));
    if (m[1]) {
      out.push(<span key={k++} className="tok-com">{m[1]}</span>);
    } else if (m[2]) {
      out.push(<span key={k++} className="tok-str">{m[2]}</span>);
    } else if (m[3]) {
      out.push(<span key={k++} className="tok-num">{m[3]}</span>);
    } else if (m[4]) {
      const word = m[4];
      const checkWord = norm === "sql" ? word.toUpperCase() : word;
      if (kwSet.has(checkWord)) {
        out.push(<span key={k++} className="tok-kw">{word}</span>);
      } else if (m[5]) {
        out.push(<span key={k++} className="tok-fn">{word}</span>);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && norm !== "sql") {
        out.push(<span key={k++} className="tok-type">{word}</span>);
      } else {
        out.push(word);
      }
      if (m[5]) out.push(m[5]);
    }
    last = m.index + m[0].length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Lightweight Zero-Dependency LaTeX / Math Renderer
 * ═══════════════════════════════════════════════════════════════════════════ */

const LATEX_SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε",
  zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ",
  lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ",
  tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
  Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  infty: "∞", pm: "±", mp: "∓", times: "×", cdot: "·", div: "÷",
  le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈",
  equiv: "≡", sim: "∼", propto: "∝",
  to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔",
  Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", mapsto: "↦",
  sum: "∑", prod: "∏", int: "∫", oint: "∮", partial: "∂", nabla: "∇",
  forall: "∀", exists: "∃", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆",
  cup: "∪", cap: "∩", emptyset: "∅",
  ldots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱",
  degree: "°", angle: "∠", perp: "⊥", parallel: "∥", therefore: "∴", because: "∵",
  land: "∧", lor: "∨", lnot: "¬", neg: "¬",
  quad: "  ", qquad: "    ", ",": " ", ";": " ", "!": ""
};

function readBraced(src: string, pos: number): [string, number] {
  while (pos < src.length && src[pos] === " ") pos++;
  if (pos >= src.length) return ["", pos];
  if (src[pos] !== "{") {
    if (src[pos] === "\\") {
      const m = src.slice(pos).match(/^\\[a-zA-Z]+/);
      if (m) return [m[0], pos + m[0].length];
    }
    return [src[pos], pos + 1];
  }
  let depth = 0;
  let i = pos;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return [src.slice(pos + 1, i), i + 1];
    }
  }
  return [src.slice(pos + 1), src.length];
}

function renderMathNodes(expr: string, keyPrefix: string): React.ReactNode[] {
  const s = expr.trim();
  const out: React.ReactNode[] = [];
  let i = 0;
  let k = 0;

  while (i < s.length) {
    // Matrix environment: \begin{pmatrix} ... \end{pmatrix}
    if (s.startsWith("\\begin{", i)) {
      const m = s.slice(i).match(/^\\begin\{([pbvBV]?matrix)\}([\s\S]*?)\\end\{\1\}/);
      if (m) {
        const env = m[1];
        const body = m[2].trim();
        const rows = body.split("\\\\").map((r) => r.split("&").map((c) => c.trim()));
        const [lDelim, rDelim] =
          env === "bmatrix" ? ["[", "]"] :
          env === "vmatrix" ? ["|", "|"] :
          env === "Bmatrix" ? ["{", "}"] :
          env === "Vmatrix" ? ["‖", "‖"] : ["(", ")"];
        out.push(
          <span key={`${keyPrefix}-m${k++}`} className="nx-math-matrix-wrap">
            <span className="nx-math-delim">{lDelim}</span>
            <span className="nx-math-matrix">
              {rows.map((row, ri) => (
                <span key={ri} className="nx-math-matrix-row">
                  {row.map((cell, ci) => (
                    <span key={ci} className="nx-math-matrix-cell">
                      {renderMathNodes(cell, `${keyPrefix}-m${k}-${ri}-${ci}`)}
                    </span>
                  ))}
                </span>
              ))}
            </span>
            <span className="nx-math-delim">{rDelim}</span>
          </span>
        );
        i += m[0].length;
        continue;
      }
    }

    if (s[i] === "\\") {
      const cmdMatch = s.slice(i + 1).match(/^([a-zA-Z]+|[,;!%{}])/);
      if (cmdMatch) {
        const cmd = cmdMatch[1];
        i += 1 + cmd.length;
        if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
          const [num, next1] = readBraced(s, i);
          const [den, next2] = readBraced(s, next1);
          i = next2;
          out.push(
            <span key={`${keyPrefix}-f${k++}`} className="nx-math-frac">
              <span className="nx-math-num">{renderMathNodes(num, `${keyPrefix}-fn${k}`)}</span>
              <span className="nx-math-den">{renderMathNodes(den, `${keyPrefix}-fd${k}`)}</span>
            </span>
          );
          continue;
        }
        if (cmd === "sqrt") {
          const [arg, next] = readBraced(s, i);
          i = next;
          out.push(
            <span key={`${keyPrefix}-sq${k++}`} className="nx-math-sqrt">
              <span className="nx-math-rad">√</span>
              <span className="nx-math-rad-body">{renderMathNodes(arg, `${keyPrefix}-sqb${k}`)}</span>
            </span>
          );
          continue;
        }
        if (cmd === "text" || cmd === "mathrm" || cmd === "operatorname") {
          const [arg, next] = readBraced(s, i);
          i = next;
          out.push(<span key={`${keyPrefix}-tx${k++}`} className="nx-math-text">{arg}</span>);
          continue;
        }
        if (cmd === "mathbf" || cmd === "boldsymbol" || cmd === "mathbb") {
          const [arg, next] = readBraced(s, i);
          i = next;
          out.push(<strong key={`${keyPrefix}-bf${k++}`} className="nx-math-bf">{renderMathNodes(arg, `${keyPrefix}-bfb${k}`)}</strong>);
          continue;
        }
        if (cmd === "left" || cmd === "right") {
          continue;
        }
        if (cmd === "%" || cmd === "{" || cmd === "}") {
          out.push(cmd);
          continue;
        }
        if (LATEX_SYMBOLS[cmd] !== undefined) {
          out.push(<span key={`${keyPrefix}-sym${k++}`} className="nx-math-sym">{LATEX_SYMBOLS[cmd]}</span>);
          continue;
        }
        out.push(<span key={`${keyPrefix}-op${k++}`} className="nx-math-text">{cmd}</span>);
        continue;
      }
      i++;
      continue;
    }

    if (s[i] === "^") {
      const [arg, next] = readBraced(s, i + 1);
      i = next;
      out.push(<sup key={`${keyPrefix}-sup${k++}`}>{renderMathNodes(arg, `${keyPrefix}-supb${k}`)}</sup>);
      continue;
    }
    if (s[i] === "_") {
      const [arg, next] = readBraced(s, i + 1);
      i = next;
      out.push(<sub key={`${keyPrefix}-sub${k++}`}>{renderMathNodes(arg, `${keyPrefix}-subb${k}`)}</sub>);
      continue;
    }
    if (s[i] === "{" || s[i] === "}") {
      i++;
      continue;
    }
    out.push(s[i]);
    i++;
  }
  return out;
}

function MathBlock({ expr, toast }: { expr: string; toast?: ToastFn }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    await copyText(expr);
    setCopied(true);
    toast?.("Copied LaTeX", "ok");
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="nx-math-block">
      <div className="nx-math-display" role="math" aria-label={expr}>
        {renderMathNodes(expr, "dm")}
      </div>
      <button
        className="nx-math-copy"
        onClick={handleCopy}
        title="Copy LaTeX"
        aria-label="Copy LaTeX equation"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Inline Renderer (Code, Bold/Italic, Strike, Inline Math, Links, Citations)
 * ═══════════════════════════════════════════════════════════════════════════ */

function isLikelyInlineMath(inner: string): boolean {
  if (!inner || !inner.trim()) return false;
  if (/^\s|\s$/.test(inner)) return false;
  // Avoid false positives on currency like "$19.99 to $49.99"
  if (/^\d[\d,.]*(\s|$)/.test(inner) && !/[\\^_=+\-*/<>α-ω]/i.test(inner)) return false;
  return true;
}

function expandCitationIndices(raw: string): number[] {
  const inner = raw.slice(1, -1).trim();
  const nums: number[] = [];
  const seen = new Set<number>();
  for (const part of inner.split(/[,;]/)) {
    const p = part.trim();
    const range = p.match(/^(\d{1,2})\s*[–-]\s*(\d{1,2})$/);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (a >= 1 && b >= a && b - a <= 10) {
        for (let n = a; n <= b; n++) {
          if (!seen.has(n)) { seen.add(n); nums.push(n); }
        }
      }
      continue;
    }
    if (/^\d{1,2}$/.test(p)) {
      const n = Number(p);
      if (n >= 1 && !seen.has(n)) { seen.add(n); nums.push(n); }
    }
  }
  return nums;
}

function renderInline(line: string, keyPrefix: string, sources?: SourceItem[]): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re =
    /(`[^`]+`|\$(?!\s)([^$\n]+?)(?<!\s)\$|\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*\n]+\*|~~[^~]+~~|\[[^\]]+\]\([^)\s]+\)|\[\d{1,2}(?:\s*[,;–-]\s*\d{1,2})*\])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const tok = m[0];
    const key = `${keyPrefix}-${i++}`;
    if (tok.startsWith("`")) {
      out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith("$") && tok.endsWith("$") && m[2] && isLikelyInlineMath(m[2])) {
      out.push(
        <span key={key} className="nx-math-inline" role="math" aria-label={m[2]}>
          {renderMathNodes(m[2], key)}
        </span>
      );
    } else if (tok.startsWith("***")) {
      out.push(
        <strong key={key}>
          <em>{tok.slice(3, -3)}</em>
        </strong>
      );
    } else if (tok.startsWith("**")) {
      out.push(<strong key={key}>{renderInline(tok.slice(2, -2), `${key}-b`, sources)}</strong>);
    } else if (tok.startsWith("~~")) {
      out.push(<del key={key}>{tok.slice(2, -2)}</del>);
    } else if (tok.startsWith("*")) {
      out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    } else if (/^\[\d{1,2}(?:\s*[,;–-]\s*\d{1,2})*\]$/.test(tok)) {
      const indices = expandCitationIndices(tok);
      const validPills = indices
        .map((idx) => ({ idx, src: sources && sources[idx - 1] }))
        .filter((x) => Boolean(x.src && x.src.url));
      if (validPills.length > 0) {
        validPills.forEach(({ idx, src }, pi) => {
          const host = domainOf(src!.url);
          const label = shortDomain(host) || String(idx);
          out.push(
            <a
              key={`${key}-c${pi}`}
              className="nx-cite-pill"
              href={safeHref(src!.url!)}
              target="_blank"
              rel="noopener noreferrer"
              title={`${host ? host + " — " : ""}${src!.title || src!.url}`}
            >
              <span className="nx-cite-domain">{label}</span>
            </a>
          );
        });
      } else if (sources && sources.length > 0) {
        // Out-of-range citation when sources exist: drop cleanly rather than printing broken brackets
        void 0;
      } else {
        // No web sources attached this turn: hide orphaned LLM citation markers like [1][5]
        void 0;
      }
    } else if (tok.startsWith("[")) {
      const lm = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      if (lm) {
        out.push(
          <a key={key} href={safeHref(lm[2])} target="_blank" rel="noopener noreferrer">
            {lm[1]}
          </a>
        );
      } else {
        out.push(tok);
      }
    } else {
      out.push(tok);
    }
    last = m.index + tok.length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Upgraded Code Block (Claude / ChatGPT / Grok Header + Syntax Highlighting)
 * ═══════════════════════════════════════════════════════════════════════════ */

function inferSnippetFilename(code: string, lang: string): string {
  const first = (code.split("\n")[0] || "").trim();
  const commentFile = first.match(/^(?:\/\/|#|<!--|--)\s*(?:file:\s*)?([\w./-]+\.[a-zA-Z0-9]{1,8})/);
  if (commentFile) {
    const raw = commentFile[1].replace(/^\/+/, "");
    return raw.startsWith("workspace/") ? `/${raw}` : `/workspace/${raw}`;
  }
  const extMap: Record<string, string> = {
    py: "py", python: "py", js: "js", javascript: "js", jsx: "jsx",
    ts: "ts", typescript: "ts", tsx: "tsx", html: "html", svg: "svg",
    css: "css", json: "json", sh: "sh", bash: "sh", sql: "sql",
    md: "md", markdown: "md", kt: "kt", kotlin: "kt", go: "go", rs: "rs"
  };
  const ext = extMap[(lang || "").toLowerCase()] || "txt";
  return `/workspace/snippet_${Date.now().toString(36).slice(-4)}.${ext}`;
}

function CodeBlock({
  lang,
  code,
  sessionId,
  onOpenArtifact,
  onFixError,
  onWorkspaceChanged,
  toast
}: {
  lang: string;
  code: string;
  sessionId?: string;
  onOpenArtifact?: (art: ArtifactPayload) => void;
  onFixError?: (prompt: string) => void;
  onWorkspaceChanged?: () => void;
  toast?: ToastFn;
}) {
  const [copied, setCopied] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [wrap, setWrap] = useState(false);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<{
    stdout: string;
    stderr: string;
    exitCode: number;
    durationMs: number;
    images: Array<{ name: string; dataUrl: string }>;
  } | null>(null);

  const normLang = (lang || "").toLowerCase().trim();
  const canRun = ["py", "python", "js", "javascript", "sh", "bash", "shell", "zsh"].includes(normLang);
  const lineCount = useMemo(() => (code ? code.split("\n").length : 0), [code]);
  const highlighted = useMemo(() => highlightCode(code, lang), [code, lang]);

  const handleCopy = async () => {
    await copyText(code);
    setCopied(true);
    toast?.("Copied code", "ok");
    setTimeout(() => setCopied(false), 1600);
  };

  const handleSave = async () => {
    try {
      await sharedBrowserShell.init();
      const target = inferSnippetFilename(code, lang);
      sharedBrowserShell.fs.writeFile(target, code);
      setSavedPath(target);
      onWorkspaceChanged?.();
      toast?.(`Saved to ${target}`, "ok");
      setTimeout(() => setSavedPath(null), 2200);
    } catch {
      toast?.("Could not save to /workspace", "err");
    }
  };

  const handleRun = async () => {
    if (running) return;
    setRunning(true);
    try {
      await sharedBrowserShell.init();
      let cmd = code;
      if (normLang === "py" || normLang === "python") {
        const tmp = `/workspace/_run_${Date.now().toString(36).slice(-4)}.py`;
        sharedBrowserShell.fs.writeFile(tmp, code);
        cmd = `python3 ${tmp}`;
      } else if (normLang === "js" || normLang === "javascript") {
        const tmp = `/workspace/_run_${Date.now().toString(36).slice(-4)}.js`;
        sharedBrowserShell.fs.writeFile(tmp, code);
        cmd = `node ${tmp}`;
      }
      const res = await execTerminalCommand(cmd, {
        runtime: "browser",
        cwd: "/workspace",
        sessionId: sessionId || "inline",
        autoPackages: true
      });
      setRunResult({
        stdout: res.stdout || "",
        stderr: res.stderr || "",
        exitCode: res.exitCode ?? 0,
        durationMs: res.durationMs ?? 0,
        images: res.images || []
      });
      onWorkspaceChanged?.();
    } catch (e: any) {
      setRunResult({
        stdout: "",
        stderr: String(e?.message || e || "Execution failed"),
        exitCode: 1,
        durationMs: 0,
        images: []
      });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className={`nx-code-block${wrap ? " wrap" : ""}`}>
      <div className="nx-code-head">
        <div className="nx-code-meta">
          <span className="nx-code-lang">{lang || "text"}</span>
          {lineCount > 1 && <span className="nx-code-lines">{lineCount} lines</span>}
        </div>
        <div className="nx-code-head-btns">
          {canRun && (
            <button
              className="nx-code-action nx-code-run"
              onClick={() => void handleRun()}
              disabled={running}
              title="Run directly in NEXUS Local Sandbox"
            >
              {running ? <Loader2 size={12} className="nx-spin" /> : <Play size={11} />}
              {running ? "Running…" : "Run"}
            </button>
          )}
          <button
            className="nx-code-action"
            onClick={() => void handleSave()}
            title="Save file to /workspace"
          >
            {savedPath ? <Check size={12} /> : <Save size={12} />} {savedPath ? "Saved" : "Save"}
          </button>
          <button
            className={`nx-code-action${wrap ? " active" : ""}`}
            onClick={() => setWrap((w) => !w)}
            title={wrap ? "Disable line wrap" : "Wrap long lines"}
            aria-label="Toggle line wrap"
          >
            <WrapText size={12} />
          </button>
          {onOpenArtifact && (
            <button
              className="nx-code-action"
              onClick={() => onOpenArtifact(extractArtifactFromCode(code, lang))}
              title="Open in Live Workbench"
            >
              <PanelRightOpen size={12} /> Workbench
            </button>
          )}
          <button className="nx-code-action" onClick={handleCopy}>
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <pre>
        <code>{highlighted}</code>
      </pre>
      {runResult && (
        <div className={`nx-inline-run${runResult.exitCode !== 0 ? " is-err" : ""}`}>
          <div className="nx-inline-run-head">
            <span className="nx-row-nowrap" style={{ gap: 6 }}>
              <Terminal size={12} />
              <strong>Sandbox Output</strong>
              <span className={`nx-badge${runResult.exitCode === 0 ? "" : " warn"}`}>
                exit {runResult.exitCode}
              </span>
              {runResult.durationMs > 0 && (
                <span className="nx-muted" style={{ fontSize: 11 }}>{runResult.durationMs}ms</span>
              )}
            </span>
            <div className="nx-row-nowrap" style={{ gap: 6 }}>
              {runResult.exitCode !== 0 && onFixError && (
                <button
                  className="nx-code-action active"
                  onClick={() =>
                    onFixError(
                      `Fix this ${lang || "code"} error:\n\nError output:\n\`\`\`\n${(runResult.stderr || runResult.stdout).slice(0, 1500)}\n\`\`\`\n\nCode:\n\`\`\`${lang}\n${code.slice(0, 4000)}\n\`\`\``
                    )
                  }
                >
                  <Sparkles size={11} /> Fix Error
                </button>
              )}
              <button className="nx-code-action" onClick={() => setRunResult(null)}>Hide</button>
            </div>
          </div>
          {runResult.stdout && <pre className="nx-inline-run-out">{runResult.stdout}</pre>}
          {runResult.stderr && <pre className="nx-inline-run-err">{runResult.stderr}</pre>}
          {!runResult.stdout && !runResult.stderr && (
            <div className="nx-muted" style={{ fontSize: 11.5, padding: "4px 0" }}>(no stdout)</div>
          )}
          {runResult.images.length > 0 && (
            <div className="nx-row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap" }}>
              {runResult.images.map((img, ii) => (
                <img
                  key={ii}
                  src={img.dataUrl}
                  alt={img.name}
                  style={{ maxWidth: 420, width: "100%", borderRadius: 8, background: "#fff", border: "1px solid var(--border)" }}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Upgraded Table Block (Column Alignment + Copy TSV)
 * ═══════════════════════════════════════════════════════════════════════════ */

function TableBlock({
  headers,
  alignments,
  rows,
  sources,
  toast,
  blockIdx
}: {
  headers: string[];
  alignments: Array<"left" | "center" | "right">;
  rows: string[][];
  sources?: SourceItem[];
  toast?: ToastFn;
  blockIdx: number;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const tsv = [headers.join("\t"), ...rows.map((r) => headers.map((_, ci) => r[ci] || "").join("\t"))].join("\n");
    await copyText(tsv);
    setCopied(true);
    toast?.("Table copied", "ok");
    setTimeout(() => setCopied(false), 1500);
  };

  const renderCellInline = (raw: string, keyPrefix: string) => {
    const parts = String(raw || "").split(/<br\s*\/?>/i);
    if (parts.length <= 1) return renderInline(raw || "", keyPrefix, sources);
    return parts.map((part, pi) => (
      <React.Fragment key={`${keyPrefix}-br-${pi}`}>
        {pi > 0 && <br />}
        {renderInline(part.trim(), `${keyPrefix}-${pi}`, sources)}
      </React.Fragment>
    ));
  };

  return (
    <div className="nx-table-card">
      <div className="nx-table-bar">
        <span className="nx-table-meta">{rows.length} {rows.length === 1 ? "row" : "rows"}</span>
        <button className="nx-code-action" onClick={handleCopy} title="Copy table for Sheets/Excel">
          {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : "Copy table"}
        </button>
      </div>
      <div className="nx-table-wrap">
        <table className="nx-table">
          <thead>
            <tr>
              {headers.map((h, hi) => (
                <th key={hi} style={{ textAlign: alignments[hi] || "left" }}>
                  {renderCellInline(h, `th${blockIdx}-${hi}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>
                {headers.map((_, ci) => (
                  <td key={ci} style={{ textAlign: alignments[ci] || "left" }}>
                    {renderCellInline(r[ci] || "", `td${blockIdx}-${ri}-${ci}`)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Block Parser (Code, Display Math, Callouts, Nested Lists, Tables, Prose)
 * ═══════════════════════════════════════════════════════════════════════════ */

type CalloutKind = "note" | "tip" | "important" | "warning" | "caution";

interface ListItem {
  text: string;
  indent: number;
  checked?: boolean;
}

type Block =
  | { type: "code"; lang: string; content: string }
  | { type: "math"; expr: string }
  | { type: "heading"; level: number; text: string }
  | { type: "hr" }
  | { type: "callout"; kind: CalloutKind; title: string; lines: string[] }
  | { type: "quote"; lines: string[] }
  | { type: "ul"; items: ListItem[] }
  | { type: "ol"; items: ListItem[] }
  | { type: "table"; headers: string[]; alignments: Array<"left" | "center" | "right">; rows: string[][] }
  | { type: "p"; lines: string[] };

function parseAlignments(sepLine: string): Array<"left" | "center" | "right"> {
  return sepLine
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => {
      const c = cell.trim();
      if (c.startsWith(":") && c.endsWith(":")) return "center";
      if (c.endsWith(":")) return "right";
      return "left";
    });
}

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fence = line.match(/^```([\w.+-]*)\s*$/);
    if (fence) {
      const lang = fence[1] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", lang, content: codeLines.join("\n") });
      continue;
    }

    // Display math block: $$ ... $$ (single-line or multi-line)
    const singleMath = line.trim().match(/^\$\$(.+)\$\$$/);
    if (singleMath) {
      blocks.push({ type: "math", expr: singleMath[1].trim() });
      i++;
      continue;
    }
    if (line.trim() === "$$") {
      const ml: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== "$$") {
        ml.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      if (ml.length) blocks.push({ type: "math", expr: ml.join("\n") });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Headings
    const h = line.match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (h) {
      blocks.push({ type: "heading", level: h[1].length, text: h[2] });
      i++;
      continue;
    }

    // GFM Table (resilient to missing outer pipes, trailing spaces, or a stray blank line while streaming)
    const isTableSep = (s: string) => /^\|?[\s:|\-]*-[\s:|\-]*\|?$/.test(s.trim()) && s.includes("|") && s.includes("-");
    const isTableLine = (s: string) => {
      const t = s.trim();
      return t.includes("|") && (/^\|/.test(t) || /\|\s*$/.test(t) || t.split("|").length >= 3);
    };
    const parseTableRow = (r: string) => {
      let t = r.trim();
      if (t.startsWith("|")) t = t.slice(1);
      if (t.endsWith("|")) t = t.slice(0, -1);
      return t.split("|").map((c) => c.trim());
    };
    if (isTableLine(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = parseTableRow(line);
      const alignments = parseAlignments(lines[i + 1]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        if (!lines[i].trim()) {
          if (i + 1 < lines.length && isTableLine(lines[i + 1]) && !isTableSep(lines[i + 1])) {
            i++;
            continue;
          }
          break;
        }
        if (!isTableLine(lines[i]) || isTableSep(lines[i])) break;
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", headers, alignments, rows });
      continue;
    }

    // Blockquote or GitHub/Claude Callout (> [!TIP], > [!NOTE], etc.)
    if (/^>\s?/.test(line)) {
      const ql: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        ql.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      const cm = ql[0]?.trim().match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
      if (cm) {
        const kind = cm[1].toLowerCase() as CalloutKind;
        const title = cm[2]?.trim() || cm[1].charAt(0).toUpperCase() + cm[1].slice(1).toLowerCase();
        blocks.push({ type: "callout", kind, title, lines: ql.slice(1).filter((l, idx) => idx > 0 || l.trim() !== "") });
      } else {
        blocks.push({ type: "quote", lines: ql });
      }
      continue;
    }

    // Unordered list (indentation-aware + task lists)
    if (/^(\s*)[-*•]\s+/.test(line)) {
      const items: ListItem[] = [];
      while (i < lines.length && /^(\s*)[-*•]\s+/.test(lines[i])) {
        const lm = lines[i].match(/^(\s*)[-*•]\s+(.*)$/)!;
        const indent = Math.min(2, Math.floor(lm[1].length / 2));
        const rawText = lm[2];
        const taskM = rawText.match(/^\[( |x|X)\]\s+(.*)$/);
        if (taskM) {
          items.push({ indent, text: taskM[2], checked: taskM[1].toLowerCase() === "x" });
        } else {
          items.push({ indent, text: rawText });
        }
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // Ordered list (indentation-aware)
    if (/^(\s*)\d+\.\s+/.test(line)) {
      const items: ListItem[] = [];
      while (i < lines.length && /^(\s*)\d+\.\s+/.test(lines[i])) {
        const lm = lines[i].match(/^(\s*)\d+\.\s+(.*)$/)!;
        const indent = Math.min(2, Math.floor(lm[1].length / 2));
        items.push({ indent, text: lm[2] });
        i++;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    // Paragraph
    const pl: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      lines[i].trim() !== "$$" &&
      !/^\$\$(.+)\$\$$/.test(lines[i].trim()) &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i].trim()) &&
      !(/^\|.*\|$/.test(lines[i].trim()) && i + 1 < lines.length && /^\|[\s:|\-]+\|$/.test(lines[i + 1].trim()))
    ) {
      pl.push(lines[i]);
      i++;
    }
    if (pl.length) blocks.push({ type: "p", lines: pl });
  }
  return blocks;
}

const CALLOUT_ICONS: Record<CalloutKind, React.ComponentType<{ size?: number }>> = {
  note: Info,
  tip: Lightbulb,
  important: Sparkles,
  warning: AlertTriangle,
  caution: ShieldAlert
};


function InteractiveChecklist({
  items,
  blockIdx,
  sources
}: {
  items: ListItem[];
  blockIdx: number;
  sources?: SourceItem[];
}) {
  const [checkedMap, setCheckedMap] = useState<Record<number, boolean>>(() => {
    const init: Record<number, boolean> = {};
    items.forEach((it, idx) => {
      if (it.checked !== undefined) init[idx] = it.checked;
    });
    return init;
  });

  const taskIndices = items.map((it, i) => (it.checked !== undefined ? i : -1)).filter((i) => i >= 0);
  const doneCount = taskIndices.filter((i) => checkedMap[i]).length;
  const pct = taskIndices.length ? Math.round((doneCount / taskIndices.length) * 100) : 0;

  return (
    <div className="nx-task-card">
      {taskIndices.length >= 2 && (
        <div className="nx-task-card-head">
          <span>Checklist Progress</span>
          <span className="nx-task-card-stat">
            {doneCount}/{taskIndices.length} · {pct}%
          </span>
          <div className="nx-task-bar">
            <i style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}
      <ul>
        {items.map((it, ii) => {
          const isTask = it.checked !== undefined;
          const isChecked = isTask ? Boolean(checkedMap[ii]) : false;
          return (
            <li
              key={ii}
              className={`${it.indent > 0 ? `nx-li-indent-${it.indent}` : ""}${isTask ? " nx-task-li" : ""}${isChecked ? " is-done" : ""}`.trim() || undefined}
            >
              {isTask && (
                <button
                  type="button"
                  className={`nx-task-box${isChecked ? " checked" : ""}`}
                  onClick={() => setCheckedMap((prev) => ({ ...prev, [ii]: !prev[ii] }))}
                  aria-pressed={isChecked}
                  aria-label={isChecked ? "Mark task incomplete" : "Mark task complete"}
                >
                  {isChecked && <Check size={10} />}
                </button>
              )}
              <span>{renderInline(it.text, `ul${blockIdx}-${ii}`, sources)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Markdown({ text, serif, sources, sessionId, onOpenArtifact, onFixError, onWorkspaceChanged, toast }: Props) {
  const cleaned = useMemo(() => stripDuplicateTrailingSources(text || "", sources), [text, sources]);
  const blocks = useMemo(() => parseBlocks(cleaned), [cleaned]);

  return (
    <div className={`nx-md${serif ? " serif" : ""}`}>
      {blocks.map((b, idx) => {
        if (b.type === "code") {
          return (
            <CodeBlock
              key={idx}
              lang={b.lang}
              code={b.content}
              sessionId={sessionId}
              onOpenArtifact={onOpenArtifact}
              onFixError={onFixError}
              onWorkspaceChanged={onWorkspaceChanged}
              toast={toast}
            />
          );
        }
        if (b.type === "math") {
          return <MathBlock key={idx} expr={b.expr} toast={toast} />;
        }
        if (b.type === "hr") return <hr key={idx} />;
        if (b.type === "heading") {
          const Tag = `h${b.level}` as "h1" | "h2" | "h3" | "h4";
          return <Tag key={idx}>{renderInline(b.text, `h${idx}`, sources)}</Tag>;
        }
        if (b.type === "callout") {
          const Icon = CALLOUT_ICONS[b.kind];
          return (
            <div key={idx} className={`nx-callout nx-callout-${b.kind}`} role="note">
              <div className="nx-callout-head">
                <Icon size={14} />
                <span>{b.title}</span>
              </div>
              {b.lines.length > 0 && (
                <div className="nx-callout-body">
                  {b.lines.map((l, li) => (
                    <p key={li}>{renderInline(l, `co${idx}-${li}`, sources)}</p>
                  ))}
                </div>
              )}
            </div>
          );
        }
        if (b.type === "quote") {
          return (
            <blockquote key={idx}>
              {b.lines.map((l, li) => (
                <p key={li}>{renderInline(l, `q${idx}-${li}`, sources)}</p>
              ))}
            </blockquote>
          );
        }
        if (b.type === "ul") {
          const hasTasks = b.items.some((it) => it.checked !== undefined);
          if (hasTasks) {
            return <InteractiveChecklist key={idx} items={b.items} blockIdx={idx} sources={sources} />;
          }
          return (
            <ul key={idx}>
              {b.items.map((it, ii) => (
                <li
                  key={ii}
                  className={it.indent > 0 ? `nx-li-indent-${it.indent}` : undefined}
                >
                  {renderInline(it.text, `ul${idx}-${ii}`, sources)}
                </li>
              ))}
            </ul>
          );
        }
        if (b.type === "ol") {
          return (
            <ol key={idx}>
              {b.items.map((it, ii) => (
                <li key={ii} className={it.indent > 0 ? `nx-li-indent-${it.indent}` : undefined}>
                  {renderInline(it.text, `ol${idx}-${ii}`, sources)}
                </li>
              ))}
            </ol>
          );
        }
        if (b.type === "table") {
          return (
            <TableBlock
              key={idx}
              headers={b.headers}
              alignments={b.alignments}
              rows={b.rows}
              sources={sources}
              toast={toast}
              blockIdx={idx}
            />
          );
        }
        return (
          <p key={idx}>
            {b.lines.map((l, li) => (
              <React.Fragment key={li}>
                {li > 0 && <br />}
                {renderInline(l, `p${idx}-${li}`, sources)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

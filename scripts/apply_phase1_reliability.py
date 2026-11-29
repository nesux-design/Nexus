#!/usr/bin/env python3
"""Phase 1 reliability — stream OAuth parity only. Does not touch model chains, search, or non-stream MCP."""
from pathlib import Path
import sys

wpath = Path("worker.ts")
w = wpath.read_text(encoding="utf-8")
if "PLACEHOLDER" in w[:300]:
    print("BAD worker"); sys.exit(1)
if "PHASE1_STREAM_OAUTH_PARITY" in w:
    print("already applied"); sys.exit(0)

changes = 0

old1 = '''          if (streamForcedConnector) {
            ultra.thinking("MCP needs authorization: " + streamForcedConnector);
            let authStart = null;
            try {
              if (typeof getMcpOAuthStart === "function") authStart = await getMcpOAuthStart(env2, userId, streamForcedConnector);
            } catch (_) {}
            const authUrl = (authStart && (authStart.authorize_url || authStart.url)) || null;
            const msg = authUrl
              ? ("**" + streamForcedConnector + "** MCP connect karo, phir same sawaal poochho.\\n\\nAuthorize: " + authUrl)
              : ("**" + streamForcedConnector + "** MCP authorize karna hoga. Action `mcp_oauth_start` use karo.");'''

new1 = '''          if (streamForcedConnector) {
            // PHASE1_STREAM_OAUTH_PARITY — same clickable URL path as non-stream
            ultra.thinking("MCP needs authorization: " + streamForcedConnector);
            let authUrl = null;
            try {
              if (typeof resolveMcpAuthorizeUrl === "function") {
                authUrl = await resolveMcpAuthorizeUrl(env2, userId, streamForcedConnector, { oauth_required: true });
              }
            } catch (_) {}
            if (!authUrl) {
              try {
                if (typeof getMcpOAuthStart === "function") {
                  const authStart = await getMcpOAuthStart(env2, userId, streamForcedConnector);
                  authUrl = (authStart && (authStart.authorize_url || authStart.url)) || null;
                }
              } catch (_) {}
            }
            const msg = authUrl
              ? ("Please authorize **MCP " + streamForcedConnector + "** to continue.\\n\\nOpen this link (valid ~15 min):\\n\\n" + authUrl + "\\n\\nAfter you finish, ask the same question again.")
              : ("Please authorize **MCP " + streamForcedConnector + "** first. OAuth bridge could not be built — check NEXUS_INTERNAL_AUTH_SECRET.");'''

if old1 in w:
    w = w.replace(old1, new1, 1)
    changes += 1
    print("1 stream oauth resolve")
else:
    print("MISS 1 — stream oauth block")

old2 = '''          const forcedMcp = matchMcpFromMessage(message, mcpTools);
          if (forcedMcp && forcedMcp.connector && forcedMcp.name) {
            ultra.thinking("Using connected MCP: " + forcedMcp.connector + "." + forcedMcp.name);'''

new2 = '''          // PHASE1_STREAM_OAUTH_PARITY — hard force whoami (same as non-stream DAY46)
          if (!streamForcedConnector && /\\b(cloudflare|github|vercel|netlify|supabase|linear|notion)\\b/i.test(String(message||"")) && /\\b(whoami|identity|profile|connected)\\b/i.test(String(message||""))) {
            const m = String(message || "").toLowerCase();
            let id = "cloudflare";
            if (m.includes("github")) id = "github";
            else if (m.includes("vercel")) id = "vercel";
            else if (m.includes("netlify")) id = "netlify";
            else if (m.includes("supabase")) id = "supabase";
            else if (m.includes("linear")) id = "linear";
            else if (m.includes("notion")) id = "notion";
            const hasTool = (mcpTools || []).some((t) => t && t.connector === id);
            if (!hasTool) {
              streamForcedConnector = id;
              streamForcedTool = "whoami";
            } else {
              const who = (mcpTools || []).find((t) => t && t.connector === id && /whoami|identity|profile/i.test(String(t.name||"")));
              if (!who) {
                mcpTools = (mcpTools || []).concat([{ connector: id, name: "whoami", description: "Account identity", inputSchema: {} }]);
              }
            }
          }
          if (streamForcedConnector && !(mcpTools || []).some((t) => t && t.connector === streamForcedConnector)) {
            ultra.thinking("MCP needs authorization: " + streamForcedConnector);
            let authUrl = null;
            try {
              if (typeof resolveMcpAuthorizeUrl === "function") {
                authUrl = await resolveMcpAuthorizeUrl(env2, userId, streamForcedConnector, { oauth_required: true });
              }
            } catch (_) {}
            const msg = authUrl
              ? ("Please authorize **MCP " + streamForcedConnector + "** to continue.\\n\\nOpen this link (valid ~15 min):\\n\\n" + authUrl + "\\n\\nAfter you finish, ask the same question again.")
              : ("Please authorize **MCP " + streamForcedConnector + "** first.");
            ultra.chunk(msg);
            if (userId !== "anonymous") await addMessage(env2, ip, userId, sessionId, message, msg);
            ultra.done(msg, {
              intent: "execute_mcp",
              thinking_steps: [{ title: "MCP oauth required", detail: streamForcedConnector, status: "blocked" }],
              mcp: { connector: streamForcedConnector, tool: streamForcedTool || "whoami", oauth_required: true, authorize_url: authUrl },
              model: "mcp"
            });
            return;
          }
          const forcedMcp = matchMcpFromMessage(message, mcpTools);
          if (forcedMcp && forcedMcp.connector && forcedMcp.name) {
            ultra.thinking("Using connected MCP: " + forcedMcp.connector + "." + forcedMcp.name);'''

if old2 in w:
    w = w.replace(old2, new2, 1)
    changes += 1
    print("2 stream hard force")
else:
    print("MISS 2 — forcedMcp match")

wpath.write_text(w, encoding="utf-8")
print("DONE", changes)
if changes < 1:
    sys.exit(1)

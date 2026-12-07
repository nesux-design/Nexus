#!/usr/bin/env python3
"""Phase 19 — integration_status DX: ISO dates, counts, mcp summary, schemaVersion."""
from pathlib import Path
import sys
w = Path("worker.ts").read_text(encoding="utf-8")
if "PHASE19_INTEGRATIONS_DX" in w:
    print("already"); sys.exit(0)
if "PLACEHOLDER" in w[:300]:
    print("BAD"); sys.exit(1)
start = w.find('case "integration_status": {')
end = w.find('case "integration_connect":', start)
if start < 0 or end < 0:
    print("MISS", start, end); sys.exit(1)
new_block = r'''case "integration_status": {
      // PHASE19_INTEGRATIONS_DX
      if (!auth.userId || auth.userId === "anonymous") {
        return apiError("USER_REQUIRED", "Valid X-User-ID required", 401);
      }
      const integrationsRaw = await listIntegrations(env2, auth.userId);
      const integrations = (integrationsRaw || []).map((row) => {
        const connectedAt = row.connected_at || row.connectedAt || null;
        return {
          app: row.app_name || row.app || row.provider,
          status: row.status || "UNKNOWN",
          connected_at: connectedAt,
          connected_at_iso: connectedAt ? new Date(Number(connectedAt) || connectedAt).toISOString() : null
        };
      });
      let mcp_tools = [];
      try {
        if (typeof getPluginToolsForUser === "function") {
          mcp_tools = await getPluginToolsForUser(env2, auth.userId, listIntegrations);
        }
      } catch (e) {
        console.error("integration_status tools", e && e.message);
      }
      const connected_apps = {};
      for (const tool of mcp_tools || []) {
        const appName = tool.app || tool.connector || "unknown";
        if (!connected_apps[appName]) connected_apps[appName] = [];
        connected_apps[appName].push({
          tool: tool.tool || tool.name,
          action: tool.action,
          description: tool.description,
          scopes_ok: tool.scopes_ok,
          required_scopes: tool.required_scopes
        });
      }
      let mcp_connectors = [];
      try {
        if (typeof listMcpConnectorsCatalog === "function") {
          mcp_connectors = await listMcpConnectorsCatalog(env2, auth.userId);
        }
      } catch (_) {}
      const availableApps = Object.keys(connected_apps).length
        ? Object.keys(connected_apps)
        : ["figma", "telegram", "discord", "canva", "wolfram", "zapier", ...(typeof GENERIC_OAUTH_PROVIDERS !== "undefined" ? GENERIC_OAUTH_PROVIDERS : [])];
      return jsonResponse({
        success: true,
        integrations,
        connectedCount: integrations.filter((i) => String(i.status).toUpperCase() === "CONNECTED").length,
        mcp_tools,
        mcp_tools_count: (mcp_tools || []).length,
        connected_apps,
        availableApps,
        mcp_connectors,
        schemaVersion: 2
      });
    }
    '''
w = w[:start] + new_block + w[end:]
w = w.replace(
    '''if (!app) {
        return new Response(JSON.stringify({ error: "app required" }), {
          status: 400,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" }
        });
      }''',
    '''if (!app) {
        return apiError("APP_REQUIRED", "app required", 400);
      }''',
    1
)
if "phase19_integrations_dx" not in w:
    for m in ["phase18_usage_dx: true", "phase17_image_dx: true", "phase16_conv_search: true"]:
        if m in w:
            w = w.replace(m, m + ",\n    phase19_integrations_dx: true", 1)
            break
Path("worker.ts").write_text(w, encoding="utf-8")
print("DONE")
assert "PHASE19_INTEGRATIONS_DX" in Path("worker.ts").read_text()

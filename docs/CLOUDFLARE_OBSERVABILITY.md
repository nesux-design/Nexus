# Cloudflare Worker Observability — NEXUS A1

This guide enables observability for the nexus-a1 Worker. It does not change application routes, Firebase authentication, search-provider order, or production code.

## Cloudflare Dashboard path

1. Open https://dash.cloudflare.com/.
2. Select the account that owns NEXUS A1.
3. Open **Workers & Pages**.
4. Select **nexus-a1**.
5. Open **Observability** (in some dashboard layouts this is under the Worker's **Settings** / **Observability** section).
6. Enable **Logs**. Enable **Invocation logs** if that option is shown.
7. Enable **Traces** if available for the account/plan.
8. Save the settings, then generate a fresh request to the Worker.
9. Return to **Observability → Logs** (and **Traces**, if enabled), select the relevant time range, and inspect the request.

Dashboard settings may be managed separately from Worker source. Confirm the saved state in the dashboard after changing it.

## Wrangler configuration alternative

If this repository is deployed with Wrangler, observability can also be declared in the Worker configuration. Merge the following into the existing wrangler.toml; do not replace the file or duplicate an existing observability section:

```toml
[observability]
enabled = true
head_sampling_rate = 1

[observability.logs]
enabled = true
invocation_logs = true

[observability.traces]
enabled = true
```

For JSONC configuration, the equivalent shape is:

```jsonc
{
  "observability": {
    "enabled": true,
    "head_sampling_rate": 1,
    "logs": {
      "enabled": true,
      "invocation_logs": true
    },
    "traces": {
      "enabled": true
    }
  }
}
```

Merge these keys into the existing configuration and preserve all bindings, routes, compatibility settings, and environment-specific configuration. Check the current Wrangler documentation and deployment tooling before applying configuration changes.

## Verify

- Confirm Logs are enabled for nexus-a1.
- Confirm Traces are enabled if supported and intentionally selected.
- Send a new request to the Worker.
- Filter Observability by Worker name and a narrow time range.
- Check invocation outcome, exceptions, outbound fetch failures, and duration.
- Do not log Firebase ID tokens, API keys, authorization headers, or full private user prompts.

## NEXUS A1 search diagnostics

For web-search troubleshooting, correlate one test request with its Worker invocation. Look for provider logs (Gemini, Groq, Google News RSS, Exa MCP, Bing News RSS, Wikipedia, Wikipedia REST, DuckDuckGo). A missing Exa success log means the request did not reach the Exa-success return path; inspect corresponding exception/fallback logs before concluding why.

Observability configuration alone does not prove that Exa was called successfully. Verify the provider-specific log for the same request.

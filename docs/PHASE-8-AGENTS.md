# Phase 8 — Background agents

## Actions
| Action | Body |
|--------|------|
| `agent_run` | `{ agent, task }` immediate |
| `agent_schedule` | `{ agent, task, inMinutes\|timeText\|runAt }` |
| `agent_jobs_list` | list your jobs |
| `agents_list` | system agents + action hints |

## Agents
code-reviewer, math-tutor, story-writer, data-analyst, career-coach, health-advisor, language-tutor, business-mentor

## Cron
`scheduled()` → `checkReminders` + `checkAgentJobs` → results as `pending_notification`

## Acceptance
```bash
curl ... -d '{"action":"agent_run","agent":"code-reviewer","task":"Review: def add(a,b): return a+b"}'
curl ... -d '{"action":"agent_schedule","agent":"career-coach","task":"3 tips for CF Workers resume","inMinutes":10}'
```

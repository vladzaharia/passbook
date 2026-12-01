---
id: use-the-assistant
title: Use the assistant
line: Describe, change, apply
status: ready
ops: assistant.getAssistantStatus, assistant.postAssistantRuns, assistant.getAssistantRunsById, assistant.postAssistantRunsByIdApply, assistant.getAssistantThreadsById
---
Start a pass assistant run from a description, read it until it ends, and apply what it proposes. The assistant works on templates, and on Test passes for a signed-in member. A key needs the `assistant:run` scope, which only a Test key can hold, and `templates:write`. Without the scope the answer is `403` [AI_KEY_SCOPE_MISSING](/developers/errors/AI_KEY_SCOPE_MISSING); a live key is [KEY_TEST_ONLY](/developers/errors/KEY_TEST_ONLY). Set `RUN_ID` and `THREAD_ID` to the ids in the answers below.

## Check it is on

`available` is false with a `reason` when the platform is off, paused or the organization has no access. `credits` holds `used`, the plan's `limit` and when it resets.

{{run ai-status}}

## Describe a template

`target.kind: new` makes a template from the `message` (4,000 characters at most). The answer is `202` with `runId`. Send an `Idempotency-Key`: a retry then returns the same run instead of spending credits twice. One run is active per thread; a second start is `409` [AI_RUN_ACTIVE](/developers/errors/AI_RUN_ACTIVE).

{{show ai-start-new}}

To work from images, upload up to two PNGs of 2 MB at most with `assistantRuns.uploadImage` and pass the ids in `imageAssetIds`.

## Change a template

`target.kind: template` proposes edits to a template you own. `target.kind: pass` does the same for a Test pass, as a signed-in member only: a key gets `403` [AI_PRINCIPAL_UNSUPPORTED](/developers/errors/AI_PRINCIPAL_UNSUPPORTED). A Live pass is not found.

{{show ai-start-change}}

## Read the run

There is no stream: read the run until `status` leaves `queued` and `running`. Every second or two is enough. `phase` says where it is and `interim` holds its latest sentence.

{{show ai-poll}}

| `status` | Meaning |
| --- | --- |
| `done` | A create run made a template: see `result` |
| `proposal` | A change run has edits to apply |
| `question` | It needs an answer: reply in the same thread |
| `cancelled`, `capped`, `refused` | It stopped, with no result |
| `upstream_error`, `failed`, `killed`, `crashed` | The run broke; the credits are refunded |

Stop a run with `assistantRuns.cancel`. The credits it used are charged.

## Apply

A proposal changes nothing until you apply it. The answer carries the new template `version`, or the pass `revision`.

{{show ai-apply}}

If the template or pass moved since the run read it, the answer is `409` [AI_PROPOSAL_STALE](/developers/errors/AI_PROPOSAL_STALE). Start a new run on the current one.

## Threads and history

Every run belongs to a thread. Pass `threadId` to follow up; the reply sees the earlier messages.

{{show ai-follow-up}}

Read a thread with its runs and messages:

{{show ai-thread}}

Delete it to purge its text now. Credits already used stay charged.

{{show ai-delete-thread}}

The history lists each template version a run saved, with the prompt and credits, and marks versions that were restored.

{{show ai-history}}

## Credits and errors

Each run reserves credits and charges what it used. These are the answers people hit:

| Code | Status | Do |
| --- | --- | --- |
| [AI_CREDITS_EXHAUSTED](/developers/errors/AI_CREDITS_EXHAUSTED) | 403 | Wait for `credits.resetsAt` or change plan |
| [AI_DAILY_LIMIT](/developers/errors/AI_DAILY_LIMIT) | 429 | Try again tomorrow |
| [AI_BUDGET_PAUSED](/developers/errors/AI_BUDGET_PAUSED) | 503 | The platform budget is spent; try later |
| [AI_UNAVAILABLE](/developers/errors/AI_UNAVAILABLE) | 503 | Read the status `reason` |
| [AI_RUN_ACTIVE](/developers/errors/AI_RUN_ACTIVE) | 409 | Wait for the active run in the thread |
| [AI_PROPOSAL_STALE](/developers/errors/AI_PROPOSAL_STALE) | 409 | Start a new run |

## Result

The template shows the change, its history lists the run, and the status `credits.used` rose by the run's `credits.charged`.

# Owner operation delivery: foreground recovery (unreleased)

Base: main 32f254de9f18e413c90e815039bbd29aead0a8b7.

## Reproduced failure, not a production diagnosis

A same-origin worker can hold the Web Lock after a tab is suspended. The foreground tab will then fail to acquire the lock and only try again at 12.5-second intervals. If the lock remains held, no claim is sent at all. A second timing gap can happen between foreground return and the first-party tab's asynchronous private-manager visibility update.

The foreground fallback is explicitly wake-driven, write-only and stops its drain at an empty claim. It neither steals the Web Lock nor bypasses the server lease, resource order, verified device admission or note account checks. It skips hydration and does not enqueue or re-send a write. It does not start a new short-period idle poll; the original safety timers remain. A hidden nonleader disconnects its fallback socket. The paired app also wakes once on a remote transition to hidden first-party presence.

The UI keeps queued, running and terminal results distinct. It checks the existing IDs on focus and applies verified receipts without a refresh. Each completed write receives a bounded, session-local timing sample; the server already stores the accepted, first/last claimed and finished times. The new optional noteConfirmedAt is recorded only for a fully verified result and only when the worker's timestamp falls within the server claim/finish interval. receiptAppliedAt records local receipt application, not actual pixels painted. Unknown times remain unknown.

## Isolated test results

No production requests were made by the test fixtures; the real Realtime diagnostic is deliberately skipped. The Node VM + JSDOM tests use synthetic IDs, mock queue transactions, and a controlled 25 ms note verification delay. The old worker is exactly the base file.

| scenario | action | before accepted→claim ms | after accepted→claim ms | after claim→note ms | after note→receipt applied ms |
|---|---|---:|---:|---:|---:|
| worker open | like | 14 | 17 | 26 | 3 |
| worker open | magazine-batch | 9 | 16 | 26 | 2 |
| closed, reopened with frozen holder | like | no claim in 2000 ms after return | 84 (0 after return) | 25 | 1 |
| closed, reopened with frozen holder | magazine-batch | no claim in 2000 ms after return | 83 (0 after return) | 26 | 1 |

The two queued actions were not resubmitted. Both confirmed without refreshing. In the closed simulation, 80 ms of intentional offline time is included in accepted→claim. The open mock timing difference is noise, not evidence of speed improvement. Actual network timing and Android Edge are not tested.

- 52 passed, 1 live diagnostic skipped (worker, remote receipt, wake, server receipt, magazine latency).
- 148 passed (action UI, action bridge, handoff, session, legacy device and notification stable reading).
- TypeScript and isolated production build passed.

## Read-only incident investigation

When an authorized operator can read the production DB, select only the matching write receipts in the original submission interval; compare the actual ID set and do not include unsubmitted actions. Do not run a claim, enqueue, update or replay for diagnostic purposes.

```sql
select j.id, j.request->>'action' as action, j.status,
       j.created_at, j.first_claimed_at, j.last_claimed_at, j.finished_at,
       j.result->>'noteConfirmedAt' as note_confirmed_at,
       extract(epoch from j.first_claimed_at-j.created_at) as acceptance_to_claim_seconds,
       extract(epoch from j.finished_at-j.last_claimed_at) as last_claim_to_finish_seconds
from public.insight_owner_action_jobs j
where j.created_at >= :window_start
  and j.created_at < :window_end
  and j.request->>'action' in ('like','add','magazine-batch')
  and j.session_id = :verified_session_id
order by j.created_at, j.id;
```

The named placeholders are for an authorized operator to bind; do not guess session identity. The old receipts may not have a separate note confirmation or UI application time. Null means unrecorded.

## Release gate

This is an isolated candidate, not a release. Production logs, real paired Edge and actual Android execution must be checked before deployment. If approved, align the app and userscript release versions and helper cache-bust values, deploy the backwards-compatible owner-actions endpoint and verify on a separate test account/environment before release. Never use existing queued production jobs as test fixtures.

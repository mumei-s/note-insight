# INSIGHT owner operation recovery candidate 2026.12.27.1 / 3.6.103

Base: a8bd3fc44bf5076a77203616f00bc2b566a21354 (2026.12.26.2 / notification 3.6.102).
The reported Android interval and 94.7–98.8s reclaims are user-provided observations, not measurements made by this branch.

## Scope
- Stop a late claim from beginning work after freeze/pagehide; preserve wake intent, resume from lifecycle events. Keep visible-tab lock fallback, owner account checks, fenced leases, and existing idle intervals.
- Synchronously prevent further authorizations on suspension. Release a pre-authorization job once; never release an in-flight authorized mutation until its work settles. A returned result can finish against the original lease; a failed receipt transport retries the same receipt once, not a note mutation.
- Add `reclaimed` only for a previously leased job; require definitive selected-target state before repeating a mutation. For recovered batches use the exact article picker or explicitly scoped legacy flags, never infer a negative from an omitted article-detail key. Keep 90 seconds as hard-kill safety; a fully terminated process cannot run release callbacks.
- The existing claim's pending CTE marks `queueEmpty` only if no other pending job exists in its transaction. Suppress only the redundant trailing claim; an actual new wake, verification or existing safety timer still works.
- Group accepted write IDs over the existing 8s optional push window in the same Edge isolate. The DB retains endpoint cooldown and owner/session checks; concurrent isolates can still have separate windows. No new tables, user observations, periodic scans or shorter idle polls.

## Local reproducible tests
`INSIGHT_BASELINE_DEVICE=/path/to/base-script.js node --test tests/owner-device-recovery.test.mjs` or use the pinned baseline in Git.
15 likes + 15 two-magazine groups, 5 controlled pre-write stops, virtual clock and fake note/worker RPC. Same 30 jobs finished and zero duplicate mutations:
| Metric | Existing | Candidate |
|---|---:|---:|
| Worker HTTP calls | 150 | 125 |
| Note calls | 95 | 95 |
| Empty claims | 40 | 10 |
| Synthetic request + response JSON bytes | 23031 | 22946 |
| Mean enqueue→finish (ms) | 17497 | 513 |
| Max enqueue→finish (ms) | 117400 | 580 |
| Reclaims | 5 | 5 |

This is modeled JSON body traffic, *not* measured Android mobile bytes, TLS/header/WebSocket traffic, or production latency. Simulated 30 write IDs at 4s intervals in one isolate: 30 prior due RPCs vs 15 grouped. An isolate boundary can reduce batching effectiveness.
Physical Android: INSIGHT foreground, note foreground / INSIGHT background, another app foreground, screen OFF — all require actual device verification. A frozen or killed browser cannot execute a userscript, so no guarantee of background execution; safe restoration is the fallback. No real note reactions or magazine changes were submitted by tests.

## Rollout / rollback
1. Run isolated PostgreSQL + owner bridge + build checks. Apply `scripts/owner-device-recovery-20261227.sql` transaction only after these pass; database uses existing atomic function, no data migrations. Check its service-role-only permissions and claim/ack on isolated synthetic rows, not production actions.
2. Deploy the matching Edge Function (index, wake, unchanged protocol/push). The old client ignores optional claim fields; do not deploy this Edge Function before the SQL due-batch helper exists.
3. Merge/publish verified app and wrapper together; update the linked device's userscript. Actual production verification must distinguish the four physical conditions. Use existing delivery metrics and aggregated logs; do not add observation collection.
4. If needed, revert client commit/publish previous versions (or new version numbers carrying reverted code to avoid auto-update downgrade issues), revert Edge Function to base, then restore the exact previous claim definition `supabase/migrations/20261203004701_insight_owner_action_interactive_claim.sql` and drop only the newly introduced `public.insight_owner_push_due_batch(uuid[])`. Never delete queued jobs or saved snapshots. Legacy single-ID push function is unchanged.

Deployment gate result: isolated GitHub Actions run 52046848946: 128 passed, 0 failed, 1 intentionally skipped live-host test; TypeScript/Vite build successful. Production migration 20261227025245 applied after the isolated tests; the corresponding SQL is retained in the migration history. Read-only production check confirmed queueEmpty/reclaimed and service_role-only batch execute privileges. Edge Function v15 ACTIVE (v14 rollback contents matched the base commit before rollout). Android physical verification remains pending.

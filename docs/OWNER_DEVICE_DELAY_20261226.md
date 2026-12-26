# Queue delay 2026-12-26 (JST)
Read-only live database aggregate, enqueue 20:47–20:51, all rows complete.
- 15 like jobs: mean created_at→first_claimed_at 1080.5 s; mean first_claimed_at→finished_at 35.9 s; 3 reclaims.
- 15 magazine-batch jobs: mean 1083.3 s / 82.1 s; 3 reclaims; each job carries 2 selections per observed user report.
- 15 magazines reads: mean 1400.3 s / 60.1 s; 2 reclaims.
- 30 status reads: mean 1370.8 s / 6.6 s; 1 reclaim.
- Reclaims are not proof of duplicate note mutations. The cause of the 18-minute no-claim window was not established from these timestamps alone.

Client changes: use the existing realtime wake and local paired hints. When a visible same-origin receiver cannot obtain the lock, attempt a bounded safety claim no more than once per minute in the absence of hints; do not use this fallback while hidden. Quiet production receiver checks no more often than 90s with a joined socket or 45s without it, apart from actual signals, queued jobs and verification. No periodic catalog/owner-feed hydration or automatic recursive gallery page fetches. Explicit status/current page reads, targeted verification, account authorization, atomic lease and stale-lease protection remain. No DB schema change.
Retired the optional local note observation capture and uploads; preserve existing observations and article maker's read/explicit common lookup.

Timing: existing server acceptance/first claim/last claim/finish, device-sampled response arrival and result time in the same receipt, cloud receipt receiptAppliedAt, cardCommittedAt when available. No extra timing RPC or history row. Device and server clocks may be unequal; result timestamp is not proof of a successful mutation.
Local VM tests use simulated IDs, network stubs and clocks; no real third-party operations. Physical Android validation still required: INSIGHT foreground, note foreground, other app foreground, display off. A frozen or killed browser cannot execute a userscript; opt-in existing device notification is the fallback, not a guarantee of execution while suspended. Do not mark physical-device verification complete without actual data.

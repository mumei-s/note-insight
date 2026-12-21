# Owner delivery client release 2026.12.21.2
Scope: app + linked browser loader and client receiver. No Supabase deploy or production write/replay of pending operations. Existing server atomic lease remains the write authorization.
Verified locally: 189 owner-action regression tests passed (0 failed); TypeScript and Vite build passed.
Isolated Windows Microsoft Edge test: https://github.com/mumei-s/note-insight/actions/runs/50802484816 (fixture only; synthetic operation IDs, network isolated).
| test | accept -> claim like / magazine | foreground -> claim like / magazine | claim -> verified result like / magazine |
|---|---|---|---|
| old open | 4 / 9 ms | n/a | 38 / 34 ms |
| new open | 2 / 4 ms | n/a | 32 / 32 ms |
| old reopen with occupied origin lock | no claim in 2 s | no claim in 2 s | n/a |
| new reopen with occupied origin lock | 212 / 215 ms (includes closed interval and test startup) | 3 / 6 ms | 32 / 31 ms |
The fixture uses a simulated note operation and RPC, real origin Web Locks, and checks exactly one mutation per synthetic operation. UI receipt application and no manual reload covered in local regression tests. These are not Android or production latency measurements.
Root cause reproduced: a hidden tab can retain the origin Web Lock, blocking a reopened foreground receiver. Explicit visible wake can claim write-only through the existing atomic, resource-scoped lease without taking the lock, repeating an enqueue, or performing background hydration. Receipt observer refreshes on foreground return; queue status is distinct from patrol completion. Server timing instrumentation is not deployed and production history could not be traced due to authorization.

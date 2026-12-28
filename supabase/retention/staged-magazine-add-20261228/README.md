# Staged magazine-add notification retention

This is a **staged candidate**, outside the production migration directory. It does not deploy, delete data, or enable maintenance when committed.

Scope: only the finalized `magazine_article_added` notification type (followed/joined magazine additions). Keep the newest 300 records per member ordered by captured time and ID. Never compact `my_article_magazine_added` or other types. Unknown capture timestamps are retained conservatively. Old rows are represented by the compact analysis projection and replay keys, not raw notification text. The magazine audit still offers recent detail and clearly labels older detail as outside retention coverage.

The baseline analysis uses capture-window boundaries, joint signature deduplication and event-time JST buckets. The candidate unions the archived and live projections before deduplication. The compact archive is in an internal, restricted schema. Replay suppression is same-member, exact-category only, uses current/legacy fingerprint, exact client signature or native notice ID, and introduces no additional per-notice HTTP request. The finalization RPC replaces the existing sync-run write for target-containing batches. Per-member automatic cleanup is disabled by default; it must not be enabled until live validation is complete.

## Synthetic check

Run `node test.cjs` with PGlite installed, from this directory. The test compares 120 real PostgreSQL query results in synthetic fixtures across three phases, including 300 caps, boundary ties, alias scopes, delayed captures, exact-time eligibility, category exclusions, repeated batch execution, legacy replay, transient field handling, role access and disabled/active finalization. It does **not** validate production data, deployment, physical reclaim, or multi-session concurrency.

## Cutover checklist

1. Rebase/check exact current SQL and Edge file versions; baseline blob `225f37557e9a13bd365e5a661436e477d3044b0b`, ingest blob `e0fd9a4005ef614970712c48849afd455cbc2fa0`, audit blob `ab77f4f2354c09586896ee79270286e583995d9e`. Review any intervening changes and all notification-history consumers. Verify actual member aliases, schema grants, RLS and SQL advisor results.
2. Measure actual eligible rows and size, archive estimate, free disk and WAL headroom. Avoid load-heavy scans and physical rewrite near the quota boundary. Take a complete scoped backup and verify restore in a separate test environment before removing any production row. Recheck whether older audit events need a minimal per-magazine summary rather than explicit coverage limitation.
3. Test real multi-session ingest/retire race, including concurrent UPDATE, legacy insert, blocked advisory lock, repeat transaction and interrupted restart. Test all analytics and stale cache behavior. Compare same fixed 7/28/30-day results, exact scopes and unrelated category counts on a production-shaped isolated copy; no other history changes.
4. Install additive migration atomically with automatic cleanup disabled and archive empty. Verify unchanged analysis and live operation. Then deploy ingest patch and audit copy. Do not activate before both are served and tested.
5. Start with a small owner-only retirement batch. Compare uncached exact analysis before/after with identical dates and protect 300 exact IDs, source counts and other category counts; stop on discrepancy. Measure disk/IO separately from logical rows. Increase batch size only with observed headroom. No blanket VACUUM FULL, paid-plan upgrade or unrestricted pruning. Continue in bounded serialized batches. Enable per-member finalization cleanup only after successful and authorized cutover. No polling or extra per-notification requests.
6. Verify production result, including incoming replay, preserved likes/comments/own-article adds and real user interface. If rollback needed, disable cleanup, restore source rows from backup with replay protection disabled under controlled transaction, restore old analysis and Edge source, validate. Do not treat normal DELETE as physical storage reclamation.

No production writes were made by this staged candidate.

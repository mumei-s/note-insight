# INSIGHT background patrol reduction — 2026-12-24

Production Supabase project: xxhaerjvrgmnadxjqetz.

At 18:21 JST, the five periodic jobs below were paused with `cron.alter_job(..., active := false)`; schedules and existing rows were retained. The previously disabled algorithm archive stays disabled.

| Job | Previous schedule | Scheduled invocations/day |
|---|---|---:|
| insight-relations-full-sync | 17 */6 * * * | 4 |
| insight-public-notification-watch | */15 * * * * | 96 |
| insight-comment-refresh | 7,22,37,52 * * * * | 96 |
| insight-avatar-refresh | 10,25,40,55 * * * * | 96 |
| insight-like-backfill | */30 * * * * | 48 |

Total removed: 340 scheduled database job invocations/day, not a measured physical disk IO reduction. The separate GitHub owner public comment workflow now keeps manual dispatch only (144 additional scheduled invocations/day removed). Existing authenticated capture and on-demand routes remain; persisted histories and previously recorded events are not deleted. Events occurring and disappearing between actual observations may be missed; users without an active capture device may have stale histories until they update. Existing comments can be fetched when the comments view first opens or the browser returns to the foreground, subject to a 60-second duplicate guard; same-document navigation retains verified history without restarting a collection. The previous automatic-status timer is removed. No periodic status check is needed.

Re-enable only a specific job if a demonstrated missing capability requires it: `select cron.alter_job(job_id := (select jobid from cron.job where jobname = '<exact job name>'), active := true);` The job definitions were not deleted. Restore the previous workflow schedule and owner status behavior together if reverting the comment collection change.

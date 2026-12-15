# Owner-only outgoing like history

In INSIGHT > スキ全履歴, open 「自分が押したスキの履歴」. It accepts a JST
date/time or an exact published ss_yr article URL. An exact URL resolves the
publication timestamp from INSIGHT, not the original draft or observed time.

A new INSIGHT action is logged when the paired worker confirms an actual
transition. On a linked browser, the notification script can also observe the
first-party article page request after a real click and confirm the exact
article and signed-in owner. No polling or backfill is added; app likes,
home/timeline likes, old versions, unpaired browsers and failures to verify
are not inferred. This does not add a background note write path.

One outgoing like can mark only the exact creator's latest previously
recorded inbound like; earlier inbound rows and other accounts are untouched.
A cancellation is recorded as a separate event and does not rewrite
the fact that the earlier response was handled. The user may manually return
a row to 未対応. The event ID fences duplicate submissions. Push is only a
wake/refresh hint, not evidence of a write.

Deployment order: SQL migration, owner action Edge Function (existing
authentication), then userscripts and dashboard. The update is not promoted
as a general notification banner. The outbound list uses an existing owner-only
server and RLS-protected storage. To disable automatic completion without
deleting the history, drop the trigger named in the migration. Revert the
Edge Function and frontend as needed; no data removal is necessary.

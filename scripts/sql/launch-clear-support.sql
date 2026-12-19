-- Launch reset: empty the support inbox so production opens with no beta-period tickets.
--
--   psql "$PROD_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/sql/launch-clear-support.sql
--
-- What it does, in one transaction:
--   * empties SupportTicket and SupportReply (replies belong to tickets);
--   * restarts the ticket-number sequence, so the first public ticket is SUP-0001;
--   * drops the `support` / `support:open` counters from DailyStat and MetricTotal, so
--     the portal Overview and /stats read 0 instead of the beta's totals.
--
-- TRUNCATE skips the row-level `support_daily_stat` trigger, which is why the counters
-- are cleared by hand below. Nothing else references SupportTicket. Users, feedback,
-- testimonials and every other table are untouched. Not reversible: take a backup first
-- if the beta tickets might be wanted later.

\echo 'Before:'
SELECT
  (SELECT count(*) FROM "SupportTicket") AS tickets,
  (SELECT count(*) FROM "SupportReply")  AS replies,
  (SELECT count(*) FROM "DailyStat"   WHERE "metric" IN ('support', 'support:open')) AS daily_rows,
  (SELECT count(*) FROM "MetricTotal" WHERE "metric" IN ('support', 'support:open')) AS total_rows;

BEGIN;

TRUNCATE "SupportReply", "SupportTicket" RESTART IDENTITY;

DELETE FROM "DailyStat"   WHERE "metric" IN ('support', 'support:open');
DELETE FROM "MetricTotal" WHERE "metric" IN ('support', 'support:open');

COMMIT;

\echo 'After (all four should be 0):'
SELECT
  (SELECT count(*) FROM "SupportTicket") AS tickets,
  (SELECT count(*) FROM "SupportReply")  AS replies,
  (SELECT count(*) FROM "DailyStat"   WHERE "metric" IN ('support', 'support:open')) AS daily_rows,
  (SELECT count(*) FROM "MetricTotal" WHERE "metric" IN ('support', 'support:open')) AS total_rows;

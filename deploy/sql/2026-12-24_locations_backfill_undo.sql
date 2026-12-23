-- 還原 2026-12-24_locations_backfill.sql：只刪 created_at 是記號時間 2026-12-24 00:00:00+08 的 locations 列。
-- Asana 1221771790161214。預設試跑（ROLLBACK）；真的還原加 -v apply=1：
--   psql -U admin_user -W -d event -v apply=1 -f 2026-12-24_locations_backfill_undo.sql
-- 注意：補上之後若會員又改過活動，那列會被程式更新座標（created_at 不變），還原一樣會刪掉它；
--       刪掉後回到「補之前」的狀態，下次會員再存檔時程式會重新寫。

\set ON_ERROR_STOP on
\set QUIET on
\pset footer off

BEGIN;

SELECT 'before' AS step,
       (SELECT count(*) FROM locations) AS locations,
       (SELECT count(*) FROM locations WHERE created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08') AS marked;

DELETE FROM locations WHERE created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM locations WHERE created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08') THEN
    RAISE EXCEPTION 'undo guard: 還有記號時間的列';
  END IF;
END $$;

SELECT 'after' AS step, (SELECT count(*) FROM locations) AS locations;

\if :{?apply}
COMMIT;
SELECT 'COMMITTED' AS result;
\else
ROLLBACK;
SELECT 'DRY-RUN: ROLLBACK（沒有改動；要還原請加 -v apply=1）' AS result;
\endif

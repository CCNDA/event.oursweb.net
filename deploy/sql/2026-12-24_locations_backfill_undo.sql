-- 還原 2026-12-24_locations_backfill.sql：只刪 created_at 是記號時間 2026-12-24 00:00:00+08 的 locations 列。
-- Asana 1221771790161214。預設試跑（ROLLBACK）；真的還原加 -v apply=1：
--   psql -U admin_user -W -d event -v apply=1 -f 2026-12-24_locations_backfill_undo.sql
-- 注意：補上之後若會員又改過活動，那列會被程式更新座標（created_at 不變），還原一樣會刪掉它；
--       刪掉後回到「補之前」的狀態，下次會員再存檔時程式會重新寫。

\set ON_ERROR_STOP on
\set QUIET on
\pset footer off
-- 沒帶 -v apply 就當 0；之後看值不是看有沒有定義（-v apply=0 也是試跑）
\if :{?apply}
\else
\set apply 0
\endif

BEGIN;

-- 等鎖最多 5 秒；程式那邊有長交易卡著就直接失敗，不要讓網站排隊等這支（小布 12/26 建議）
SET LOCAL lock_timeout = '5s';

LOCK TABLE locations IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE _undo_n ON COMMIT DROP AS
SELECT count(*) AS n FROM locations WHERE created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08';

SELECT 'before' AS step,
       (SELECT count(*) FROM locations) AS locations,
       (SELECT count(*) FROM locations WHERE created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08') AS marked;

-- 刪除＋守門：真的有刪（不是 0 列）、刪掉列數＝刪前記號列數、刪完沒剩記號列
DO $$
DECLARE n_before bigint; n_del bigint;
BEGIN
  SELECT n INTO n_before FROM _undo_n;
  IF n_before = 0 THEN RAISE EXCEPTION 'undo guard: 沒有記號時間的列（沒補過或已還原）'; END IF;
  DELETE FROM locations WHERE created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08';
  GET DIAGNOSTICS n_del = ROW_COUNT;
  RAISE NOTICE 'deleted %', n_del;
  IF n_del <> n_before THEN RAISE EXCEPTION 'undo guard: 刪了 % 列，記號列有 % 列', n_del, n_before; END IF;
  IF EXISTS (SELECT 1 FROM locations WHERE created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08') THEN
    RAISE EXCEPTION 'undo guard: 還有記號時間的列';
  END IF;
END $$;

SELECT 'after' AS step, (SELECT count(*) FROM locations) AS locations;

\if :apply
COMMIT;
SELECT 'COMMITTED' AS result;
\else
ROLLBACK;
SELECT 'DRY-RUN: ROLLBACK（沒有改動；要還原請加 -v apply=1）' AS result;
\endif

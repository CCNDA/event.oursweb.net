-- 還原 2026-12-24_locations_srid_unique.sql：拿掉 locations_post_id_key、記下的列 SRID 改回 0、刪掉記錄表
-- 預設是試跑（ROLLBACK）。
--   試跑：psql -U admin_user -W -d event -f 2026-12-24_locations_srid_unique_undo.sql
--   還原：psql -U admin_user -W -d event -v apply=1 -f 2026-12-24_locations_srid_unique_undo.sql
-- 只改 locations_srid0_bak_20261224 裡的 id；之後程式新寫的列（4326）不動。
-- 記錄表是空的時候（套用時沒有 SRID 0 列）只拔索引、刪表。等鎖最多 5 秒。
-- 記下的列若之後被程式改過位置（變成程式寫的 4326），還原也會改回 0——座標不變、附近結果不變，只是標記。

\set ON_ERROR_STOP on
\set QUIET on
\pset footer off
\if :{?apply}
\else
\set apply 0
\endif

BEGIN;

SET LOCAL lock_timeout = '5s';
LOCK TABLE locations IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF to_regclass('public.locations_srid0_bak_20261224') IS NULL THEN
    RAISE EXCEPTION 'undo guard1: 沒有 locations_srid0_bak_20261224（沒套用過或已還原）';
  END IF;
END $$;

SELECT 'before' AS step,
       (SELECT count(*) FROM locations) AS locations,
       (SELECT count(*) FROM locations_srid0_bak_20261224) AS recorded,
       (SELECT count(*) FROM locations WHERE ST_SRID(geometry) = 0) AS srid0;

DROP INDEX IF EXISTS locations_post_id_key;

UPDATE locations SET geometry = ST_SetSRID(geometry, 0)
 WHERE id IN (SELECT id FROM locations_srid0_bak_20261224)
   AND geometry IS NOT NULL;

DO $$
DECLARE
  n_bak bigint; n_present bigint; n_back0 bigint;
BEGIN
  SELECT count(*) INTO n_bak FROM locations_srid0_bak_20261224;
  SELECT count(*) INTO n_present FROM locations l JOIN locations_srid0_bak_20261224 b ON b.id = l.id
   WHERE l.geometry IS NOT NULL;
  SELECT count(*) INTO n_back0 FROM locations l JOIN locations_srid0_bak_20261224 b ON b.id = l.id
   WHERE ST_SRID(l.geometry) = 0;
  -- 記錄表是空的（套用時本來就沒有 SRID 0 列）：只拔索引、刪表，沒有列要改回
  IF n_back0 <> n_present THEN RAISE EXCEPTION 'undo guard2: 還在的 % 列只改回 % 列', n_present, n_back0; END IF;
  IF to_regclass('public.locations_post_id_key') IS NOT NULL THEN RAISE EXCEPTION 'undo guard2: 索引還在'; END IF;
END $$;

DROP TABLE locations_srid0_bak_20261224;

SELECT 'after' AS step,
       (SELECT count(*) FROM locations) AS locations,
       (SELECT count(*) FROM locations WHERE ST_SRID(geometry) = 0) AS srid0,
       (SELECT count(*) FROM locations WHERE ST_SRID(geometry) = 4326) AS srid4326;

\if :apply
COMMIT;
\echo '已還原'
\else
ROLLBACK;
\echo '試跑：檢查通過，已 ROLLBACK。要還原請加 -v apply=1'
\endif

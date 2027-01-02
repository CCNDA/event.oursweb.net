-- 還原 2027-01-02_locations_sync.sql：照備份表一次一次倒著退，拿掉唯一索引，最後刪掉備份表。
-- 🔴 先把程式退回上一版，再跑這支：新版程式沒有唯一索引就寫不進 locations。
--   試跑：sudo -u postgres psql -d event -f 2027-01-02_locations_sync_undo.sql
--   還原：sudo -u postgres psql -d event -v apply=1 -f 2027-01-02_locations_sync_undo.sql
-- 套用以後會員自己改過位置、或刪掉的活動，那一列不退，留著會員改的（kept 欄會列出有幾個）。
-- D（套用時拿掉的舊列）只有活動從那時到現在完全沒被動過才放回去：刪除、清掉地點、改過任何東西都不放。
--   這種列本來就是「活動已刪、或沒有地點卻還留著」的錯資料，分不清楚時不放回去比較安全，不會讓刪掉的活動又出現。

\set ON_ERROR_STOP on
\set QUIET on
\pset footer off
\if :{?apply}
\else
\set apply 0
\endif

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
LOCK TABLE locations IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF to_regclass('public.locations_sync_bak_20270102') IS NULL THEN
    RAISE EXCEPTION 'undo guard1: 沒有備份表（沒套用過，或已經還原）';
  END IF;
END $$;

SELECT 'before' AS step, (SELECT count(*) FROM locations) AS locations,
       (SELECT count(*) FROM locations_sync_bak_20270102) AS recorded,
       (SELECT coalesce(max(run), 0) FROM locations_sync_bak_20270102) AS runs;

DROP INDEX IF EXISTS locations_post_id_key;
CREATE TEMP TABLE _undone (action char(1), n bigint) ON COMMIT DROP;
CREATE TEMP TABLE _before ON COMMIT DROP AS SELECT * FROM locations;

DO $$
DECLARE r int; n bigint; bad bigint;
BEGIN
  FOR r IN SELECT DISTINCT run FROM locations_sync_bak_20270102 ORDER BY run DESC LOOP
    DELETE FROM locations l USING locations_sync_bak_20270102 b
     WHERE b.run = r AND b.action = 'I' AND l.id = b.id AND l.deleted_at IS NULL
       AND ST_AsEWKB(l.geometry) = ST_AsEWKB(b.new_geometry);
    GET DIAGNOSTICS n = ROW_COUNT; INSERT INTO _undone VALUES ('I', n);
    UPDATE locations l SET geometry = b.old_geometry FROM locations_sync_bak_20270102 b
     WHERE b.run = r AND b.action = 'U' AND l.id = b.id AND l.deleted_at IS NULL
       AND ST_AsEWKB(l.geometry) = ST_AsEWKB(b.new_geometry);
    GET DIAGNOSTICS n = ROW_COUNT; INSERT INTO _undone VALUES ('U', n);
    INSERT INTO locations (id, post_id, geometry, created_at, updated_at)
    SELECT b.id, b.post_id, b.old_geometry, b.old_created_at, b.old_updated_at
      FROM locations_sync_bak_20270102 b
     WHERE b.run = r AND b.action = 'D'
       AND EXISTS (SELECT 1 FROM posts p WHERE p.id = b.post_id
                      AND p.deleted_at IS NOT DISTINCT FROM b.post_deleted_at
                      AND p.lat IS NOT DISTINCT FROM b.post_lat AND p.lng IS NOT DISTINCT FROM b.post_lng
                      AND p.updated_at IS NOT DISTINCT FROM b.post_updated_at)
       AND NOT EXISTS (SELECT 1 FROM locations l WHERE l.post_id = b.post_id AND l.deleted_at IS NULL);
    GET DIAGNOSTICS n = ROW_COUNT; INSERT INTO _undone VALUES ('D', n);
  END LOOP;
  -- 沒記在備份裡的列，一列都不可以動到
  SELECT count(*) INTO bad
    FROM _before b LEFT JOIN locations l ON l.id = b.id
   WHERE NOT EXISTS (SELECT 1 FROM locations_sync_bak_20270102 k WHERE k.id = b.id)
     AND (l.id IS NULL OR ST_AsEWKB(l.geometry) IS DISTINCT FROM ST_AsEWKB(b.geometry) OR l.updated_at <> b.updated_at);
  IF bad <> 0 THEN RAISE EXCEPTION 'undo guard2: 有 % 列不在備份裡卻被動到', bad; END IF;
  SELECT count(*) INTO bad FROM (SELECT post_id FROM locations WHERE deleted_at IS NULL GROUP BY post_id HAVING count(*) > 1) x;
  IF bad <> 0 THEN RAISE EXCEPTION 'undo guard2: 還原後有 % 個活動兩列以上', bad; END IF;
END $$;

SELECT 'after' AS step, (SELECT count(*) FROM locations) AS locations,
       (SELECT coalesce(sum(n), 0) FROM _undone) AS undone,
       (SELECT count(*) FROM locations_sync_bak_20270102) - (SELECT coalesce(sum(n), 0) FROM _undone) AS kept;

DROP TABLE locations_sync_bak_20270102;

\if :apply
COMMIT;
\echo '已還原'
\else
ROLLBACK;
\echo '試跑：檢查通過，已 ROLLBACK。要還原請加 -v apply=1'
\endif

-- 還原 2027-01-02_locations_sync.sql：照備份表退回去，拿掉唯一索引，最後刪掉備份表。
-- 🔴 先把程式退回上一版，再跑這支：新版程式沒有唯一索引就寫不進 locations。
--   試跑：sudo -u postgres psql -d event -f 2027-01-02_locations_sync_undo.sql
--   還原：sudo -u postgres psql -d event -v apply=1 -f 2027-01-02_locations_sync_undo.sql
-- 以會員的為準：套用以後會員動過的活動（改過任何東西、刪除、清掉地點，位置一樣也算），整個活動的地點都維持現在的樣子，不退。
--   怎麼算沒人動過：第一次就補好、活動的刪除時間、座標、更新時間跟那時記的都一樣，而且地點那一列還是補資料寫好時的樣子。
--   第二次以後才補到的，是第一次之後會員新增或改過的，一律不退。
--   分不清楚就不退：留著的是跟活動一致的位置，不會讓刪掉的活動又出現。kept 欄是沒退的備份筆數。
-- 跑的時候擋住別人存活動和地點（讀不擋），判斷完到做完之間不會有人改。等鎖最多 5 秒，拿不到就整筆回滾，改時段重跑。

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
LOCK TABLE posts IN SHARE MODE;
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

-- 會員動過的活動：下面都不碰
CREATE TEMP TABLE _keep ON COMMIT DROP AS
SELECT b.post_id
  FROM locations_sync_bak_20270102 b
  LEFT JOIN posts p ON p.id = b.post_id
  LEFT JOIN locations l ON l.post_id = b.post_id AND l.deleted_at IS NULL
 WHERE b.run > 1 -- 第一次做完全部都對齊了，之後才補到的，就是會員在那之後新增或改過的
    OR p.id IS NULL
    OR p.deleted_at IS DISTINCT FROM b.post_deleted_at OR p.updated_at IS DISTINCT FROM b.post_updated_at
    OR p.lat IS DISTINCT FROM b.post_lat OR p.lng IS DISTINCT FROM b.post_lng
    OR CASE WHEN b.action = 'D' THEN l.id IS NOT NULL
            ELSE l.id IS DISTINCT FROM b.id OR l.updated_at IS DISTINCT FROM b.new_updated_at
                 OR ST_AsEWKB(l.geometry) IS DISTINCT FROM ST_AsEWKB(b.new_geometry) END;
CREATE TEMP TABLE _todo ON COMMIT DROP AS
SELECT * FROM locations_sync_bak_20270102 WHERE post_id NOT IN (SELECT post_id FROM _keep);

DO $$
DECLARE n bigint; bad bigint;
BEGIN
  DELETE FROM locations l USING _todo b WHERE b.action = 'I' AND l.id = b.id;
  GET DIAGNOSTICS n = ROW_COUNT; INSERT INTO _undone VALUES ('I', n);
  UPDATE locations l SET geometry = b.old_geometry FROM _todo b WHERE b.action = 'U' AND l.id = b.id;
  GET DIAGNOSTICS n = ROW_COUNT; INSERT INTO _undone VALUES ('U', n);
  INSERT INTO locations (id, post_id, geometry, created_at, updated_at)
  SELECT id, post_id, old_geometry, old_created_at, old_updated_at FROM _todo WHERE action = 'D';
  GET DIAGNOSTICS n = ROW_COUNT; INSERT INTO _undone VALUES ('D', n);
  -- 沒記在備份裡的列、會員動過的活動，一列都不可以動到
  SELECT count(*) INTO bad
    FROM _before b LEFT JOIN locations l ON l.id = b.id
   WHERE (NOT EXISTS (SELECT 1 FROM locations_sync_bak_20270102 k WHERE k.id = b.id) OR b.post_id IN (SELECT post_id FROM _keep))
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

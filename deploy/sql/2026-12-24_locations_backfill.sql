-- 活動網：補 locations（附近清單只查這張表；2025-06-22 之後新增的活動都沒寫進來）
-- Asana 1221771790161214。程式修正（fix/nearby-locations）上線之後再跑，免得補完又漏。
--
-- 預設是試跑：做完全部檢查後 ROLLBACK，不留下任何改動。
--   試跑：psql -U admin_user -W -d event -f 2026-12-24_locations_backfill.sql
--   套用：psql -U admin_user -W -d event -v apply=1 -f 2026-12-24_locations_backfill.sql
--   （-v apply=0 也是試跑）
-- 套用前先 \d locations 確認 created_at 是 timestamp with time zone（12/24 正式庫已查：是）。
-- 還原：2026-12-24_locations_backfill_undo.sql（只刪這支補的列，靠 created_at 記號辨認）
--
-- 補哪些：posts 沒刪除、lat／lng 都有、在合法範圍、不是 (0,0)、還沒有 locations 列。
-- geometry 是 POINT、座標 (lng, lat)、SRID 4326：跟修正後程式（Sequelize v6）寫的一樣（cora-lab 實測）。
-- 2025-06 以前的 39,028 列是 SRID 0；欄位 geometry(Point) 不限 SRID，附近查詢轉 geography 時兩種都當 WGS84，結果相同。
-- created_at 用固定記號時間，還原靠它。
-- 重跑會被守門 1 擋下（記號時間已存在）；要重補先跑還原檔。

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

-- 補資料期間擋住程式寫 locations（只擋寫不擋讀），免得會員同時存同一篇多寫一列
LOCK TABLE locations IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE _bf_target ON COMMIT DROP AS
SELECT p.id
  FROM posts p
 WHERE p.deleted_at IS NULL
   AND p.lat IS NOT NULL AND p.lng IS NOT NULL
   AND p.lat BETWEEN -90 AND 90
   AND p.lng BETWEEN -180 AND 180
   AND NOT (p.lat = 0 AND p.lng = 0)
   AND NOT EXISTS (SELECT 1 FROM locations l WHERE l.post_id = p.id);

SELECT 'before' AS step,
       (SELECT count(*) FROM locations) AS locations,
       (SELECT count(*) FROM _bf_target) AS targets;

-- 守門 1：記號時間還沒有人用過（還原只刪這個時間的列）
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM locations WHERE created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08') THEN
    RAISE EXCEPTION 'guard1: locations 已經有記號時間 2026-12-24 00:00:00+08 的列（補過了？先看還原檔）';
  END IF;
END $$;

INSERT INTO locations (post_id, geometry, created_at, updated_at)
SELECT p.id, ST_SetSRID(ST_MakePoint(p.lng, p.lat), 4326), TIMESTAMPTZ '2026-12-24 00:00:00+08', now()
  FROM posts p
  JOIN _bf_target t ON t.id = p.id;

-- 守門 2：補完之後，符合條件的活動都有 locations、沒有一篇兩列、座標與 posts 一致；補的列 SRID 4326、全表只有 0 或 4326
DO $$
DECLARE
  n_missing bigint; n_dup bigint; n_mism bigint; n_srid bigint; n_added bigint; n_target bigint;
BEGIN
  SELECT count(*) INTO n_target FROM _bf_target;
  SELECT count(*) INTO n_added FROM locations WHERE created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08';
  SELECT count(*) INTO n_missing
    FROM posts p
   WHERE p.deleted_at IS NULL AND p.lat IS NOT NULL AND p.lng IS NOT NULL
     AND p.lat BETWEEN -90 AND 90 AND p.lng BETWEEN -180 AND 180 AND NOT (p.lat = 0 AND p.lng = 0)
     AND NOT EXISTS (SELECT 1 FROM locations l WHERE l.post_id = p.id);
  SELECT count(*) INTO n_dup FROM (SELECT post_id FROM locations GROUP BY post_id HAVING count(*) > 1) x;
  SELECT count(*) INTO n_mism
    FROM locations l JOIN posts p ON p.id = l.post_id
   WHERE l.created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08'
     AND (ST_X(l.geometry) <> p.lng OR ST_Y(l.geometry) <> p.lat);
  SELECT count(*) INTO n_srid FROM locations
   WHERE ST_SRID(geometry) NOT IN (0, 4326)
      OR (created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08' AND ST_SRID(geometry) <> 4326);
  IF n_added <> n_target THEN RAISE EXCEPTION 'guard2: 補了 % 列，目標 % 列', n_added, n_target; END IF;
  IF n_missing <> 0 THEN RAISE EXCEPTION 'guard2: 補完還有 % 篇沒有 locations', n_missing; END IF;
  IF n_dup <> 0 THEN RAISE EXCEPTION 'guard2: 有 % 篇活動有兩列以上 locations', n_dup; END IF;
  IF n_mism <> 0 THEN RAISE EXCEPTION 'guard2: % 列座標和 posts 不一致', n_mism; END IF;
  IF n_srid <> 0 THEN RAISE EXCEPTION 'guard2: % 列 SRID 不對（補的要 4326、全表只能 0／4326）', n_srid; END IF;
END $$;

SELECT 'after' AS step,
       (SELECT count(*) FROM locations) AS locations,
       (SELECT count(*) FROM locations WHERE created_at = TIMESTAMPTZ '2026-12-24 00:00:00+08') AS rows_added;

-- 抽查：台北車站 20 公里內、還沒結束、上架中的活動數（附近清單同一個查法）
SELECT 'nearby_taipei_main_20km' AS check, count(*) AS n
  FROM locations INNER JOIN posts ON posts.id = locations.post_id,
       (SELECT ST_MakePoint(121.5170, 25.0478)::geography AS poi) AS poi
 WHERE ST_DWithin(geometry, poi, 20000)
   AND posts.end_date >= now()
   AND posts.status = 0;

\if :apply
COMMIT;
SELECT 'COMMITTED' AS result;
\else
ROLLBACK;
SELECT 'DRY-RUN: ROLLBACK（沒有改動；要套用請加 -v apply=1）' AS result;
\endif

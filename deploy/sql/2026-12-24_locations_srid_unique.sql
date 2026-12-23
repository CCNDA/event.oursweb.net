-- 活動網：locations 舊列 SRID 0 → 4326、post_id 加唯一索引（Asana 1221800654139652，附近清單後續）
-- 在 2026-12-24_locations_backfill.sql 之後跑（補完再統一；先跑也可以，兩支互不衝突）。
--
-- 預設是試跑：做完全部檢查後 ROLLBACK，不留下任何改動。
--   試跑：psql -U admin_user -W -d event -f 2026-12-24_locations_srid_unique.sql
--   套用：psql -U admin_user -W -d event -v apply=1 -f 2026-12-24_locations_srid_unique.sql
--   （-v apply=0 也是試跑）
-- 還原：2026-12-24_locations_srid_unique_undo.sql
--
-- 做什麼：
--   1. 2025-06 以前程式寫的列 SRID 是 0，之後（Sequelize v6）與補資料寫的是 4326。座標本身就是 WGS84，
--      只是沒標 SRID；這裡只改標記（ST_SetSRID），不動座標、不動 updated_at。
--      改了哪幾列記在 locations_srid0_bak_20261224（id），還原靠它；還原完那張表會刪掉。
--   2. post_id 加唯一索引 locations_post_id_key：一篇活動只能有一列（程式 createOrUpdate 先查再寫，
--      同時存同一篇時可能多寫一列；有索引之後第二筆會報錯、被呼叫端記 log）。
--      不寫進 Sequelize 模型：啟動時 sync() 會補建模型宣告的索引，萬一有重複就整站起不來。
-- 附近查詢會轉 geography 算距離，SRID 0 與 4326 都當 WGS84，改前改後結果相同（守門 3 實算比對）。

\set ON_ERROR_STOP on
\set QUIET on
\pset footer off
\if :{?apply}
\else
\set apply 0
\endif

BEGIN;

-- 改的期間擋住程式寫 locations（只擋寫不擋讀）
LOCK TABLE locations IN SHARE ROW EXCLUSIVE MODE;

-- 守門 1：沒跑過、資料形狀對
DO $$
DECLARE
  n_dup bigint; n_soft bigint; n_srid bigint;
BEGIN
  IF to_regclass('public.locations_srid0_bak_20261224') IS NOT NULL THEN
    RAISE EXCEPTION 'guard1: locations_srid0_bak_20261224 已存在（跑過了？先看還原檔）';
  END IF;
  IF to_regclass('public.locations_post_id_key') IS NOT NULL THEN
    RAISE EXCEPTION 'guard1: 索引 locations_post_id_key 已存在';
  END IF;
  SELECT count(*) INTO n_dup FROM (SELECT post_id FROM locations GROUP BY post_id HAVING count(*) > 1) x;
  IF n_dup <> 0 THEN
    RAISE EXCEPTION 'guard1: 有 % 篇活動有兩列以上 locations，先清重複再加索引', n_dup;
  END IF;
  -- locations 是 paranoid 模型；程式刪除一律 force（硬刪）。有軟刪列的話唯一索引會擋到之後重建，先停下來看
  SELECT count(*) INTO n_soft FROM locations WHERE deleted_at IS NOT NULL;
  IF n_soft <> 0 THEN
    RAISE EXCEPTION 'guard1: 有 % 列軟刪的 locations，先確認再加索引', n_soft;
  END IF;
  SELECT count(*) INTO n_srid FROM locations WHERE geometry IS NOT NULL AND ST_SRID(geometry) NOT IN (0, 4326);
  IF n_srid <> 0 THEN
    RAISE EXCEPTION 'guard1: 有 % 列 SRID 不是 0 也不是 4326', n_srid;
  END IF;
END $$;

-- 改前快照：每列到固定點（台北車站）的 geography 距離，改後要一模一樣
CREATE TEMP TABLE _su_before ON COMMIT DROP AS
SELECT id, ST_Distance(geometry::geography, ST_SetSRID(ST_MakePoint(121.5170, 25.0478), 4326)::geography) AS d
  FROM locations WHERE geometry IS NOT NULL;

SELECT 'before' AS step,
       (SELECT count(*) FROM locations) AS locations,
       (SELECT count(*) FROM locations WHERE ST_SRID(geometry) = 0) AS srid0,
       (SELECT count(*) FROM locations WHERE ST_SRID(geometry) = 4326) AS srid4326;

CREATE TABLE locations_srid0_bak_20261224 AS
SELECT id FROM locations WHERE geometry IS NOT NULL AND ST_SRID(geometry) = 0;
ALTER TABLE locations_srid0_bak_20261224 ADD PRIMARY KEY (id);

UPDATE locations SET geometry = ST_SetSRID(geometry, 4326)
 WHERE id IN (SELECT id FROM locations_srid0_bak_20261224);

CREATE UNIQUE INDEX locations_post_id_key ON locations (post_id);

-- 守門 2／3：全部 4326、記下的列數對、索引在且唯一、距離逐列不變
DO $$
DECLARE
  n_srid0 bigint; n_bak bigint; n_now4326 bigint; n_diff bigint; is_uniq boolean;
BEGIN
  SELECT count(*) INTO n_srid0 FROM locations WHERE geometry IS NOT NULL AND ST_SRID(geometry) <> 4326;
  SELECT count(*) INTO n_bak FROM locations_srid0_bak_20261224;
  SELECT count(*) INTO n_now4326 FROM locations l JOIN locations_srid0_bak_20261224 b ON b.id = l.id
   WHERE ST_SRID(l.geometry) = 4326;
  SELECT i.indisunique INTO is_uniq FROM pg_index i WHERE i.indexrelid = to_regclass('public.locations_post_id_key');
  SELECT count(*) INTO n_diff
    FROM _su_before b JOIN locations l ON l.id = b.id
   WHERE ST_Distance(l.geometry::geography, ST_SetSRID(ST_MakePoint(121.5170, 25.0478), 4326)::geography) IS DISTINCT FROM b.d;
  IF n_srid0 <> 0 THEN RAISE EXCEPTION 'guard2: 還有 % 列不是 4326', n_srid0; END IF;
  IF n_now4326 <> n_bak THEN RAISE EXCEPTION 'guard2: 記下 % 列，改成 4326 的 % 列', n_bak, n_now4326; END IF;
  IF is_uniq IS DISTINCT FROM true THEN RAISE EXCEPTION 'guard2: locations_post_id_key 不在或不是唯一索引'; END IF;
  IF n_diff <> 0 THEN RAISE EXCEPTION 'guard3: % 列距離跟改前不同', n_diff; END IF;
END $$;

SELECT 'after' AS step,
       (SELECT count(*) FROM locations) AS locations,
       (SELECT count(*) FROM locations WHERE ST_SRID(geometry) = 4326) AS srid4326,
       (SELECT count(*) FROM locations_srid0_bak_20261224) AS changed;

\if :apply
COMMIT;
\echo '已套用：SRID 統一 4326、locations_post_id_key 已建'
\else
ROLLBACK;
\echo '試跑：全部檢查通過，已 ROLLBACK（沒有改任何東西）。要套用請加 -v apply=1'
\endif

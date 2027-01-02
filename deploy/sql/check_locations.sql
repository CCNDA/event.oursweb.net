-- 活動網：每日核對 locations（附近清單只查這張表）。只讀，一行輸出七個數，全部 0 才對：
--   missing|dup|mismatch|extra|null_geom|srid_other|no_index
-- missing    活動沒刪除、有有效座標，卻沒有有效的列
-- dup        一個活動有兩個以上有效的列
-- mismatch   座標跟活動不一樣
-- extra      活動已刪除、或沒有有效座標，有效的列卻還留著
-- null_geom  有效的列，座標是空的
-- srid_other 有效的列，SRID 不是 4326
-- no_index   唯一索引不見了、或同名但內容不對（1＝不對；新版程式沒有它就寫不進去）。表、欄位、條件都要對
-- 有效的定義跟 2027-01-02_locations_sync.sql 一樣。任一項不是 0：再跑一次那支就會對齊。
\set ON_ERROR_STOP on
SET default_transaction_read_only = on;
WITH want AS (
  SELECT id, lat, lng FROM posts p
   WHERE p.deleted_at IS NULL AND p.lat IS NOT NULL AND p.lng IS NOT NULL
     AND p.lat BETWEEN -90 AND 90 AND p.lng BETWEEN -180 AND 180 AND NOT (p.lat = 0 AND p.lng = 0)),
live AS (SELECT * FROM locations WHERE deleted_at IS NULL)
SELECT (SELECT count(*) FROM want w WHERE NOT EXISTS (SELECT 1 FROM live l WHERE l.post_id = w.id))
  || '|' || (SELECT count(*) FROM (SELECT post_id FROM live GROUP BY post_id HAVING count(*) > 1) x)
  || '|' || (SELECT count(*) FROM live l JOIN want w ON w.id = l.post_id WHERE ST_X(l.geometry) <> w.lng OR ST_Y(l.geometry) <> w.lat)
  || '|' || (SELECT count(*) FROM live l WHERE NOT EXISTS (SELECT 1 FROM want w WHERE w.id = l.post_id))
  || '|' || (SELECT count(*) FROM live WHERE geometry IS NULL)
  || '|' || (SELECT count(*) FROM live WHERE ST_SRID(geometry) <> 4326)
  || '|' || (SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = to_regclass('public.locations_post_id_key') AND i.indisunique AND i.indisvalid
             AND pg_get_indexdef(i.indexrelid) = 'CREATE UNIQUE INDEX locations_post_id_key ON public.locations USING btree (post_id) WHERE (deleted_at IS NULL)') THEN 0 ELSE 1 END);

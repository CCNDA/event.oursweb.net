-- 活動網：每日核對 locations（附近清單只查這張表）。只讀，一行輸出：
--   missing|dup|mismatch|orphan|deleted_post|srid_other
-- missing      沒刪除、有合法經緯度、不是 (0,0) 卻沒有 locations（或那列 geometry 是 NULL）的活動
-- dup          一篇活動兩列以上
-- mismatch     locations 座標跟活動 lat／lng 不一樣（活動改了位置沒同步），
--              或活動已經沒有有效座標（清空、超出範圍、(0,0)）但 locations 還留著（abs(NULL) 原本算不到）
-- orphan       locations 指到不存在的活動
-- deleted_post locations 還掛著已刪除的活動
-- srid_other   SRID 不是 4326（統一之後應為 0；統一前 SRID 0 不算）
-- 由 deploy/check-locations.sh 呼叫；Asana 1221800654139652
\set ON_ERROR_STOP on
SET default_transaction_read_only = on;
SELECT
  (SELECT count(*) FROM posts p
    WHERE p.deleted_at IS NULL AND p.lat IS NOT NULL AND p.lng IS NOT NULL
      AND p.lat BETWEEN -90 AND 90 AND p.lng BETWEEN -180 AND 180 AND NOT (p.lat = 0 AND p.lng = 0)
      AND NOT EXISTS (SELECT 1 FROM locations l WHERE l.post_id = p.id AND l.deleted_at IS NULL AND l.geometry IS NOT NULL))
  || '|' ||
  (SELECT count(*) FROM (SELECT post_id FROM locations WHERE deleted_at IS NULL GROUP BY post_id HAVING count(*) > 1) x)
  || '|' ||
  (SELECT count(*) FROM locations l JOIN posts p ON p.id = l.post_id
    WHERE l.deleted_at IS NULL AND p.deleted_at IS NULL AND l.geometry IS NOT NULL
      AND (NOT (p.lat IS NOT NULL AND p.lng IS NOT NULL
                AND p.lat BETWEEN -90 AND 90 AND p.lng BETWEEN -180 AND 180 AND NOT (p.lat = 0 AND p.lng = 0))
           OR abs(ST_X(l.geometry) - p.lng) > 1e-9 OR abs(ST_Y(l.geometry) - p.lat) > 1e-9))
  || '|' ||
  (SELECT count(*) FROM locations l WHERE l.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.id = l.post_id))
  || '|' ||
  (SELECT count(*) FROM locations l JOIN posts p ON p.id = l.post_id WHERE l.deleted_at IS NULL AND p.deleted_at IS NOT NULL)
  || '|' ||
  (SELECT count(*) FROM locations WHERE geometry IS NOT NULL AND ST_SRID(geometry) NOT IN (0, 4326)
      OR (ST_SRID(geometry) = 0 AND to_regclass('public.locations_srid0_bak_20261224') IS NOT NULL));

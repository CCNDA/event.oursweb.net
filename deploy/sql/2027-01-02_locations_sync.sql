-- 活動網：讓 locations（附近清單只查這張表）跟活動的經緯度完全一致，並加唯一索引。一支、一個交易做完。
-- 取代 2026-12-24 的 backfill、srid_unique 兩支（分開跑中間有空檔，小鹿 2027-01-02 審查）。
--
-- 預設是試跑：做完全部檢查後 ROLLBACK，資料、索引、備份表都不會改；但 locations 的流水號會往前跳（PostgreSQL 的序號不跟著回滾），
-- 不影響資料，不要手動設回去。中途失敗回滾也一樣。
--   試跑：sudo -u postgres psql -d event -f 2027-01-02_locations_sync.sql
--   套用：sudo -u postgres psql -d event -v apply=1 -f 2027-01-02_locations_sync.sql
-- 還原：2027-01-02_locations_sync_undo.sql（先把程式退回上一版再還原，新版程式要有唯一索引才能寫）
--
-- 順序：① 先跑這支 → ② 再上新版程式 → ③ 程式上好以後再跑一次這支。
--   ① 要在前面：新版程式的寫法靠唯一索引。舊版程式從 2025-06 起就寫不進 locations，不會跟這支搶。
--   ③ 補 ①、② 中間新增或改位置的活動。可以重複跑，沒有差別就是 0 筆。
--
-- 做什麼（有效的列＝deleted_at 是空的；有效座標＝兩個都有、在範圍內、不是 (0,0)、活動沒刪除）：
--   D 活動已刪除或沒有有效座標，locations 還留著 → 刪掉
--   U 座標是空的、跟活動不一樣、或 SRID 不是 4326 → 改成活動現在的座標（只動 geometry，不動時間）
--   I 活動有有效座標但沒有有效的列 → 補一列
--   改到的每一列，改前的整列都先記在 locations_sync_bak_20270102；也記當時的活動狀態和寫好後的更新時間，還原時才分得出會員後來有沒有動過。
--   活動表只讀一次（_posts），後面的判斷和備份都用這一份：跑到一半會員改了活動，記下來的是改之前的樣子，還原時就看得出他動過。
--   最後加部分唯一索引 locations_post_id_key（WHERE deleted_at IS NULL）：一個活動只能有一個有效的列。
-- 鎖：擋住別人寫 locations，不擋讀。等鎖最多 5 秒，拿不到就整筆回滾，改時段重跑。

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

-- 守門 1：形狀不對就先停，不動手
DO $$
DECLARE n bigint; def text;
BEGIN
  SELECT count(*) INTO n FROM pg_trigger WHERE tgrelid = 'locations'::regclass AND NOT tgisinternal;
  IF n <> 0 THEN RAISE EXCEPTION 'guard1: locations 上有 % 個 trigger，先確認再跑', n; END IF;
  SELECT count(*) INTO n FROM (SELECT post_id FROM locations WHERE deleted_at IS NULL GROUP BY post_id HAVING count(*) > 1) x;
  IF n <> 0 THEN RAISE EXCEPTION 'guard1: 有 % 個活動有兩列以上，先看是哪幾個再跑', n; END IF;
  SELECT count(*) INTO n FROM locations WHERE geometry IS NOT NULL AND ST_SRID(geometry) NOT IN (0, 4326);
  IF n <> 0 THEN RAISE EXCEPTION 'guard1: 有 % 列 SRID 不是 0 也不是 4326', n; END IF;
  SELECT indexdef INTO def FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'locations_post_id_key';
  IF def IS NOT NULL AND def !~ '^CREATE UNIQUE INDEX locations_post_id_key ON public\.locations USING btree \(post_id\) WHERE \(deleted_at IS NULL\)$' THEN
    RAISE EXCEPTION 'guard1: 已經有 locations_post_id_key，但內容不對：%', def;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS locations_sync_bak_20270102 (
  seq bigserial PRIMARY KEY,
  run int NOT NULL,
  action char(1) NOT NULL CHECK (action IN ('D', 'U', 'I')),
  id bigint NOT NULL,
  post_id bigint NOT NULL,
  old_geometry geometry(Point),
  old_created_at timestamptz,
  old_updated_at timestamptz,
  new_geometry geometry(Point),
  new_updated_at timestamptz,
  post_deleted_at timestamptz,
  post_lat double precision,
  post_lng double precision,
  post_updated_at timestamptz
);

CREATE TEMP TABLE _run ON COMMIT DROP AS
SELECT coalesce(max(run), 0) + 1 AS run FROM locations_sync_bak_20270102;

-- 活動表這一刻的樣子。後面一律用這份，不再讀 posts（再讀一次可能讀到會員剛改的）
CREATE TEMP TABLE _posts ON COMMIT DROP AS SELECT id, deleted_at, lat, lng, updated_at FROM posts;
ALTER TABLE _posts ADD PRIMARY KEY (id);

-- 照活動表，每個活動應該在哪裡
CREATE TEMP TABLE _want ON COMMIT DROP AS
SELECT p.id AS post_id, ST_SetSRID(ST_MakePoint(p.lng, p.lat), 4326)::geometry(Point) AS geometry
  FROM _posts p
 WHERE p.deleted_at IS NULL
   AND p.lat IS NOT NULL AND p.lng IS NOT NULL
   AND p.lat BETWEEN -90 AND 90 AND p.lng BETWEEN -180 AND 180
   AND NOT (p.lat = 0 AND p.lng = 0);
ALTER TABLE _want ADD PRIMARY KEY (post_id);

CREATE TEMP TABLE _before ON COMMIT DROP AS SELECT * FROM locations;
ALTER TABLE _before ADD PRIMARY KEY (id);

SELECT 'before' AS step, (SELECT run FROM _run) AS run,
       (SELECT count(*) FROM locations WHERE deleted_at IS NULL) AS locations,
       (SELECT count(*) FROM _want) AS should_be;

-- D
INSERT INTO locations_sync_bak_20270102 (run, action, id, post_id, old_geometry, old_created_at, old_updated_at,
                                          post_deleted_at, post_lat, post_lng, post_updated_at)
SELECT r.run, 'D', l.id, l.post_id, l.geometry, l.created_at, l.updated_at, p.deleted_at, p.lat, p.lng, p.updated_at
  FROM locations l CROSS JOIN _run r LEFT JOIN _posts p ON p.id = l.post_id
 WHERE l.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM _want w WHERE w.post_id = l.post_id);
DELETE FROM locations l USING locations_sync_bak_20270102 b, _run r
 WHERE b.run = r.run AND b.action = 'D' AND l.id = b.id;

-- U
INSERT INTO locations_sync_bak_20270102 (run, action, id, post_id, old_geometry, old_created_at, old_updated_at, new_geometry, new_updated_at,
                                          post_deleted_at, post_lat, post_lng, post_updated_at)
SELECT r.run, 'U', l.id, l.post_id, l.geometry, l.created_at, l.updated_at, w.geometry, l.updated_at, p.deleted_at, p.lat, p.lng, p.updated_at
  FROM locations l JOIN _want w ON w.post_id = l.post_id JOIN _posts p ON p.id = l.post_id CROSS JOIN _run r
 WHERE l.deleted_at IS NULL AND ST_AsEWKB(l.geometry) IS DISTINCT FROM ST_AsEWKB(w.geometry);
UPDATE locations l SET geometry = b.new_geometry
  FROM locations_sync_bak_20270102 b, _run r
 WHERE b.run = r.run AND b.action = 'U' AND l.id = b.id;

-- I
WITH ins AS (
  INSERT INTO locations (post_id, geometry, created_at, updated_at)
  SELECT w.post_id, w.geometry, now(), now() FROM _want w
   WHERE NOT EXISTS (SELECT 1 FROM locations l WHERE l.post_id = w.post_id AND l.deleted_at IS NULL)
   ORDER BY w.post_id
  RETURNING id, post_id, geometry, updated_at)
INSERT INTO locations_sync_bak_20270102 (run, action, id, post_id, new_geometry, new_updated_at,
                                          post_deleted_at, post_lat, post_lng, post_updated_at)
SELECT r.run, 'I', ins.id, ins.post_id, ins.geometry, ins.updated_at, p.deleted_at, p.lat, p.lng, p.updated_at
  FROM ins JOIN _posts p ON p.id = ins.post_id CROSS JOIN _run r;

CREATE UNIQUE INDEX IF NOT EXISTS locations_post_id_key ON locations (post_id) WHERE deleted_at IS NULL;

-- 守門 2：做完以後，有效的列跟活動表一列不差；沒記在備份裡的列，整列都沒被動到
DO $$
DECLARE n bigint; r int; ok boolean;
BEGIN
  SELECT run INTO r FROM _run;
  SELECT count(*) INTO n
    FROM (SELECT * FROM locations WHERE deleted_at IS NULL) l FULL JOIN _want w ON w.post_id = l.post_id
   WHERE l.id IS NULL OR w.post_id IS NULL OR ST_AsEWKB(l.geometry) IS DISTINCT FROM ST_AsEWKB(w.geometry);
  IF n <> 0 THEN RAISE EXCEPTION 'guard2: 還有 % 個活動跟 locations 對不起來', n; END IF;
  SELECT (SELECT count(*) FROM locations WHERE deleted_at IS NULL) - (SELECT count(*) FROM _want) INTO n;
  IF n <> 0 THEN RAISE EXCEPTION 'guard2: 有效的列多了 %', n; END IF;
  SELECT count(*) INTO n
    FROM _before b LEFT JOIN locations l ON l.id = b.id
   WHERE NOT EXISTS (SELECT 1 FROM locations_sync_bak_20270102 k WHERE k.run = r AND k.id = b.id)
     AND (l.id IS NULL OR l.post_id <> b.post_id OR ST_AsEWKB(l.geometry) IS DISTINCT FROM ST_AsEWKB(b.geometry)
          OR l.created_at <> b.created_at OR l.updated_at <> b.updated_at OR l.deleted_at IS DISTINCT FROM b.deleted_at);
  IF n <> 0 THEN RAISE EXCEPTION 'guard2: 有 % 列沒記在備份裡卻被改到', n; END IF;
  SELECT count(*) INTO n
    FROM locations l JOIN _before b ON b.id = l.id
   WHERE l.post_id <> b.post_id OR l.created_at <> b.created_at OR l.updated_at <> b.updated_at;
  IF n <> 0 THEN RAISE EXCEPTION 'guard2: 有 % 列改到座標以外的欄位', n; END IF;
  SELECT i.indisunique AND i.indisvalid INTO ok FROM pg_index i WHERE i.indexrelid = to_regclass('public.locations_post_id_key');
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'guard2: 唯一索引沒有建好'; END IF;
END $$;

SELECT 'after' AS step,
       (SELECT count(*) FROM locations WHERE deleted_at IS NULL) AS locations,
       count(*) FILTER (WHERE b.action = 'D') AS deleted,
       count(*) FILTER (WHERE b.action = 'U' AND ST_AsBinary(b.old_geometry) IS NOT DISTINCT FROM ST_AsBinary(b.new_geometry)) AS srid_only,
       count(*) FILTER (WHERE b.action = 'U' AND ST_AsBinary(b.old_geometry) IS DISTINCT FROM ST_AsBinary(b.new_geometry)) AS moved,
       count(*) FILTER (WHERE b.action = 'I') AS added
  FROM _run r LEFT JOIN locations_sync_bak_20270102 b ON b.run = r.run;

\if :apply
COMMIT;
\echo '已套用'
\else
ROLLBACK;
\echo '試跑：檢查都通過，已 ROLLBACK（資料沒有改；流水號可能往前跳，不影響）。要套用請加 -v apply=1'
\endif

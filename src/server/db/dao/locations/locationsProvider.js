const bcrypt = require('co-bcryptjs')
const hashids = require('src/shared/utils/hashids-plus')
const models = require('src/server/db/models')
const co = require('co')
import moment from 'moment'
import {
  isFinite,
  map,
  mapKeys,
  camelCase
} from 'lodash'

const strictNum = function (v) {
  if (typeof v === 'number') return v
  if (typeof v === 'string' && v.trim() !== '') return Number(v.trim())
  return NaN
}

/* 活動的 lat/lng → locations 用的 [lng, lat]；不是有效經緯度回 null。
   條件要跟 deploy/sql/2027-01-02_locations_sync.sql、check_locations.sql 一樣。 */
const pointFrom = exports.pointFrom = function (lat, lng) {
  const la = strictNum(lat)
  const ln = strictNum(lng)
  if (!isFinite(la) || !isFinite(ln)) return null
  if (la < -90 || la > 90 || ln < -180 || ln > 180) return null
  if (la === 0 && ln === 0) return null
  return [ln, la]
}

/* 新增、修改、刪除活動以後，讓 locations（附近清單只查這張表）跟活動一致。只在 PostGIS 有用，其他回 'skip'。
   不收呼叫端的經緯度，一律重讀活動表：兩個人同時改同一個活動時，先存的人可能比較晚跑到這裡，用他手上的會蓋回舊位置。
   ① 先鎖住活動那一列，同一個活動的同步就會排隊，後面的一定讀到最後存的；
   ② 再寫 locations。這要是另外一句：同一句裡看不到排隊時別人剛寫好的列。
   鎖用 FOR NO KEY UPDATE：locations.post_id 有外鍵，用 FOR UPDATE 會跟正在跑的 SQL 檔互相等。
   靠部分唯一索引 locations_post_id_key 保證一個活動一列，要先跑 2027-01-02_locations_sync.sql。
   錯誤往外丟，呼叫端記 log；漏掉的由每日核對（deploy/check-locations.sh）抓出來。 */
exports.syncPost = function* (postId) {
  const { sequelize } = models
  const { QueryTypes } = sequelize
  if (sequelize.options.dialect !== 'postgres') return 'skip'
  const id = strictNum(postId)
  if (!Number.isSafeInteger(id) || id <= 0) return 'skip'

  return yield sequelize.transaction({ isolationLevel: 'READ COMMITTED' }, co.wrap(function* (transaction) {
    yield sequelize.query("SET LOCAL lock_timeout = '10s'", { transaction })
    const rows = yield sequelize.query(
      'SELECT lat, lng, deleted_at FROM posts WHERE id = $id::bigint FOR NO KEY UPDATE',
      { type: QueryTypes.SELECT, bind: { id }, transaction })
    const post = rows[0]
    const point = post && !post.deleted_at ? pointFrom(post.lat, post.lng) : null
    if (!point) {
      yield sequelize.query('DELETE FROM locations WHERE post_id = $id::bigint AND deleted_at IS NULL', { bind: { id }, transaction })
      return 'removed'
    }
    yield sequelize.query(
      `INSERT INTO locations (post_id, geometry, created_at, updated_at)
       VALUES ($id::bigint, ST_SetSRID(ST_MakePoint($lng::float8, $lat::float8), 4326), now(), now())
       ON CONFLICT (post_id) WHERE deleted_at IS NULL
       DO UPDATE SET geometry = excluded.geometry, updated_at = excluded.updated_at`,
      { bind: { id, lng: point[0], lat: point[1] }, transaction })
    return 'saved'
  }))
}

/* 附近查詢的參數：一律轉成數字、檢查範圍，不合格回 null（呼叫端回空結果）。
   經緯度 lat ±90、lng ±180；距離（公尺）> 0 且 ≤ NEARBY_MAX_DIST；筆數是 1～NEARBY_MAX_LIMIT 的整數，
   沒給用預設、超過上限就用上限。前端只會送 1000／3000／5000／10000 公尺、5～50 筆。 */
const NEARBY_MAX_DIST = exports.NEARBY_MAX_DIST = 50000
const NEARBY_MAX_LIMIT = exports.NEARBY_MAX_LIMIT = 100
const NEARBY_DEFAULT_LIMIT = 20

const nearByParams = exports.nearByParams = function (limit, pattern) {
  if (!pattern || typeof pattern !== 'object') return null
  const lat = strictNum(pattern.lat)
  const lng = strictNum(pattern.lng)
  const dist = strictNum(pattern.dist)
  if (!isFinite(lat) || lat < -90 || lat > 90) return null
  if (!isFinite(lng) || lng < -180 || lng > 180) return null
  if (!isFinite(dist) || dist <= 0 || dist > NEARBY_MAX_DIST) return null

  let lim = NEARBY_DEFAULT_LIMIT
  if (limit !== undefined && limit !== null && limit !== '') {
    lim = strictNum(limit)
    if (!Number.isInteger(lim) || lim < 1) return null
    if (lim > NEARBY_MAX_LIMIT) lim = NEARBY_MAX_LIMIT
  }
  return { lat, lng, dist, limit: lim }
}

/* eslint-disable max-len, camelcase */
exports.nearBy = function* (limit, pattern) {
  const {
    sequelize
  } = models
  const {
    dialect
  } = sequelize.options
  /* PostGIS only */
  if (dialect !== 'postgres') return {}

  const p = nearByParams(limit, pattern)
  if (!p) return {}

  const todayStart = moment().startOf('day').utc().format('YYYY-MM-DD HH:mm:ss.SSS Z')

  /* 所有值都走 bind（PostgreSQL 參數），SQL 字串裡不放任何外來的值。
     Thanks to http://gis.stackexchange.com/questions/41242/how-to-find-the-nearest-point-from-poi-in-postgis */
  const sql = `SELECT posts.id,
                      posts.title,
                      posts.lat,
                      posts.lng,
                      posts.start_date,
                      posts.end_date,
                      posts.open_date,
                      posts.close_date,
                      ST_Distance(geometry, poi)/1000 AS distance
               FROM locations INNER JOIN posts ON (posts.id = locations.post_id),
                    (select ST_MakePoint($lng::float8, $lat::float8)::geography as poi) as poi
               WHERE ST_DWithin(geometry, poi, $dist::float8)
                     AND posts.end_date >= $todayStart::timestamptz
                     AND posts.status = $status::int
                     AND posts.deleted_at IS NULL
                     AND locations.deleted_at IS NULL
               ORDER BY ST_Distance(geometry, poi)
               LIMIT $limit::int;`

  const result = yield sequelize.query(sql, {
    type: sequelize.QueryTypes.SELECT,
    bind: {
      lng: p.lng,
      lat: p.lat,
      dist: p.dist,
      todayStart: todayStart,
      status: 0,
      limit: p.limit
    }
  })
  return map(result, (item) => mapKeys(item, (value, key) => camelCase(key)))
}

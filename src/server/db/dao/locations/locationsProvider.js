const bcrypt = require('co-bcryptjs')
const hashids = require('src/shared/utils/hashids-plus')
const models = require('src/server/db/models')
import moment from 'moment'
import {
  isFinite,
  map,
  mapKeys,
  camelCase
} from 'lodash'

exports.create = function* (postId, info) {
  const fillable = [
    'postId',
    'geometry'
  ]
  if (!isFinite(+postId)) return false
  info.postId = postId
  return yield models.locations.create(info, {
    fields: fillable
  })
}

exports.createOrUpdate = function* (postId, info) {
  if (!isFinite(+postId)) return false
  const location = yield models.locations.findOne({
    where: {
      postId: postId
    }
  })

  if (!location) {
    const fillable = [
      'postId',
      'geometry'
    ]
    info.postId = postId
    return yield models.locations.create(info, {
      fields: fillable
    })
  } else {
    const fillable = [
      'geometry'
    ]
    return yield location.update(info, {
      fields: fillable
    })
  }
}

exports.destroy = function* (postId) {
  if (!isFinite(+postId)) return false
  const location = yield models.locations.findOne({
    where: {
      postId: postId
    }
  })
  if (!location) return null
  return yield location.destroy({
    force: true
  })
}

/* 附近查詢的參數：一律轉成數字、檢查範圍，不合格回 null（呼叫端回空結果）。
   經緯度 lat ±90、lng ±180；距離（公尺）> 0 且 ≤ NEARBY_MAX_DIST；筆數是 1～NEARBY_MAX_LIMIT 的整數，
   沒給用預設、超過上限就用上限。前端只會送 1000／3000／5000／10000 公尺、5～50 筆。 */
const NEARBY_MAX_DIST = exports.NEARBY_MAX_DIST = 50000
const NEARBY_MAX_LIMIT = exports.NEARBY_MAX_LIMIT = 100
const NEARBY_DEFAULT_LIMIT = 20

const strictNum = function (v) {
  if (typeof v === 'number') return v
  if (typeof v === 'string' && v.trim() !== '') return Number(v.trim())
  return NaN
}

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

/* 活動的 lat/lng → locations 用的 [lng, lat]；不是有效經緯度回 null */
const num = function (v) {
  if (typeof v === 'number') return v
  if (typeof v === 'string' && v.trim() !== '') return Number(v.trim())
  return NaN
}
const pointFrom = exports.pointFrom = function (lat, lng) {
  const la = num(lat)
  const ln = num(lng)
  if (!isFinite(la) || !isFinite(ln)) return null
  if (la < -90 || la > 90 || ln < -180 || ln > 180) return null
  if (la === 0 && ln === 0) return null
  return [ln, la]
}

/* 新增／修改活動後同步 locations（附近清單只查這張表）。只在 PostGIS 有用。
   傳存檔後活動的 lat/lng：有效 → 寫入或更新；清空、無效或 (0,0) → 刪掉 locations 列，
   免得活動還掛在舊位置。不是 postgres 回 'skip'。錯誤往外丟，呼叫端記 log。 */
exports.syncPost = function* (postId, lat, lng) {
  const { dialect } = models.sequelize.options
  if (dialect !== 'postgres') return 'skip'
  if (!isFinite(+postId)) return 'skip'
  const point = pointFrom(lat, lng)
  if (!point) return yield exports.destroy(postId)
  return yield exports.createOrUpdate(postId, { geometry: point })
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

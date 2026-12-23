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
exports.nearBy = function* (limit = 20, pattern) {
  const {
    sequelize
  } = models
  const {
    dialect
  } = sequelize.options
  /* PostGIS only */
  if (dialect !== 'postgres') return {}

  if (typeof pattern === 'undefined' || pattern === null) return {}
  if (!isFinite(parseFloat(pattern.lat))) return {}
  if (!isFinite(parseFloat(pattern.lng))) return {}
  if (!isFinite(parseFloat(pattern.dist))) return {}

  const status = 0
  const todayStart = moment().startOf('day').utc().format('YYYY-MM-DD HH:mm:ss.SSS Z')

  /* Thanks to http://gis.stackexchange.com/questions/41242/how-to-find-the-nearest-point-from-poi-in-postgis */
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
                    (select ST_MakePoint(${pattern.lng},${pattern.lat})::geography as poi) as poi
               WHERE ST_DWithin(geometry, poi, ${pattern.dist})
                     AND posts.end_date >= '${todayStart}'
                     AND posts.status = ${status}
               ORDER BY ST_Distance(geometry, poi)
               LIMIT ${limit};`

  const result = yield sequelize.query(sql, {
    type: sequelize.QueryTypes.SELECT
  })
  return map(result, (item) => mapKeys(item, (value, key) => camelCase(key)))
}

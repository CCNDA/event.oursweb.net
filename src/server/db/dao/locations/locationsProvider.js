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
const pointFrom = exports.pointFrom = function (lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined || lat === '' || lng === '') return null
  const la = Number(lat)
  const ln = Number(lng)
  if (!isFinite(la) || !isFinite(ln)) return null
  if (la < -90 || la > 90 || ln < -180 || ln > 180) return null
  if (la === 0 && ln === 0) return null
  return [ln, la]
}

/* 新增／修改活動後同步 locations（附近清單只查這張表）。只在 PostGIS 有用；
   回傳 'skip'（不是 postgres 或沒有有效經緯度）或寫入結果。錯誤往外丟，呼叫端記 log。 */
exports.syncPost = function* (postId, lat, lng) {
  const { dialect } = models.sequelize.options
  if (dialect !== 'postgres') return 'skip'
  if (!isFinite(+postId)) return 'skip'
  const point = pointFrom(lat, lng)
  if (!point) return 'skip'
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

import Resource from 'koa-resource-router'
import db from 'src/server/db'
import hashids from 'src/shared/utils/hashids-plus'
import request from 'superagent'
import config from 'config'

const Post = db.posts
const Location = db.locations

// 公開搜尋（scope=post）的分頁：limit 是 1～SEARCH_MAX_LIMIT 的整數（超過就夾到上限，不是數字用預設），
// offset 是 0 以上的整數（不是就 0）。不夾的話 limit=100000 一次拉整表（2026-12-24 小布審查建議）
export const SEARCH_MAX_LIMIT = 100
export const SEARCH_DEFAULT_LIMIT = 20
export function searchPaging (offset, limit) {
  const toInt = (v) => {
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) return parseInt(v, 10)
    if (typeof v === 'number' && Number.isInteger(v)) return v
    return NaN
  }
  let l = toInt(limit)
  if (!(l >= 1)) l = SEARCH_DEFAULT_LIMIT
  if (l > SEARCH_MAX_LIMIT) l = SEARCH_MAX_LIMIT
  let o = toInt(offset)
  if (!(o >= 0)) o = 0
  return { offset: o, limit: l }
}

export default new Resource('searches', {
  // GET /searches
  index: function *(next) {
    const { scope } = this.request.query

    if (scope === 'post') {
      const status = 0
      const { pattern } = this.request.query
      const { offset, limit } = searchPaging(this.request.query.offset, this.request.query.limit)
      this.body = hashids.encodeJson(
        yield Post.search(pattern, status, offset, limit))
    }

    if (scope === 'nearby') {
      const { limit, pattern } = this.request.query
      let q = {}
      try {
        q = JSON.parse(pattern)
      } catch (err) {/* error */}

      this.body = hashids.encodeJson(
        yield Location.nearBy(limit, q))
    }

    if (scope === 'geocode') {
      const { address } = this.request.query

      this.body = yield new Promise((resolve, reject) => {
        request
        .get('https://maps.googleapis.com/maps/api/geocode/json')
        .set('Accept', 'application/json')
        .query({ key: config.googleApiKey })
        .query({ address: address })
        .end(function (err, res) {
          if (!err && res.body) {
            resolve(res.body)
          } else {
            reject(err)
          }
        })
      })
    }
  }
})

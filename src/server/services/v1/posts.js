import Resource from 'koa-resource-router'
import validate from 'parameter'
import parse from 'co-body'
import hashids from 'src/shared/utils/hashids-plus'
import RestAuth from 'src/server/passport/auth/rest-auth'
import db from 'src/server/db'
import nunjucks from 'nunjucks'
import moment from 'moment'
import { isEmpty, isFinite, isNumber } from 'lodash'
import queryType from 'query-types'
import { fetchOrgDataByCid } from './ogs'
import { fetchOrgData } from './usersInfo'

const debug = require('debug')
const Post = db.posts
const UsersInfo = db.usersInfo
const Location = db.locations

// 活動地點欄（Asana 1221892712321486）：發文者可以自己填活動地址，不再一律被主辦單位地址蓋掉。
// 長度上限都在資料庫欄位內（posts.address／zipcode 是 TEXT，city／country 是 VARCHAR 255）。
export const VENUE_RULES = {
  address: { type: 'string', required: false, allowEmpty: true, max: 200 },
  city: { type: 'string', required: false, allowEmpty: true, max: 50 },
  zipcode: { type: 'string', required: false, allowEmpty: true, max: 20 },
  country: { type: 'string', required: false, allowEmpty: true, max: 50 }
}

function trimmedOrNull (v) {
  const s = typeof v === 'string' ? v.trim() : ''
  return s || null
}

// 沒填的地點欄：新增時是 null；修改時要寫空字串，因為 config/sequelize 設了 omitNull，null 不會寫進資料庫、會留下舊值
function blankOr (v, saved) {
  const s = trimmedOrNull(v)
  if (s) return s
  return saved ? '' : null
}

// 主辦單位／資料庫的值原樣用；是 null 而且是修改 → 空字串（同上，omitNull 會讓 null 留下舊值）
function valueOrBlank (v, saved) {
  if (v != null) return v
  return saved ? '' : null
}

// 名錄機構（cid 是正數）比 cid；不在名錄裡的（cid 是 null 或 0）比主辦名稱；一邊有名錄一邊沒有 → 當作換了主辦
function directoryCid (v) {
  return v != null && Number(v) > 0 ? String(v) : null
}

function sameOrganiser (saved, cid, ocname) {
  const a = directoryCid(saved.cid)
  const b = directoryCid(cid)
  if (a && b) return a === b
  if (a || b) return false
  const name = trimmedOrNull(saved.ocname)
  return name != null && name === trimmedOrNull(ocname)
}

// org：主辦單位資料 { cid, ocname, contact, zipcode, country, city, address }
// cid／ocname／contact 一律用主辦單位的。
// 發文者送了非空的地址 → 地址、城市、郵遞區號用發文者的（沒填就是空的：新增 null、修改空字串，不混主辦單位的），國家沒填才用主辦單位的；
// 修改時根本沒送 address（前台編輯表單沒有地址欄）、主辦單位沒換、資料庫原本有地址 → 保留資料庫現有的地點，不蓋回主辦單位的
// （不然 API 設好的活動地點，同工在前台改一次標題就被洗掉；PR #48 自動審查第①點）。
// 這時有送 city／zipcode／country 的照送的（去頭尾空白），沒送的才用資料庫原本的。
// 主辦單位換了（cid 不同）→ 地點跟著換成新主辦單位的，不留舊主辦的地址。
// 其他情況（新增沒送、送了空白字串）→ 跟以前一樣，四欄全用主辦單位的；要清回主辦地址就送 address: ''。
// 先讀完 org 再動 body：org 是 null（查不到會員資料）時在這裡就丟錯，body 保持原樣（跟以前一樣）。
export function applyOrganiser (body, org, saved) {
  const { cid, ocname, contact, zipcode, country, city, address } = org
  const venueAddress = trimmedOrNull(body.address)
  body.cid = cid
  body.ocname = ocname
  body.contact = contact
  if (venueAddress) {
    body.address = venueAddress
    body.city = blankOr(body.city, saved)
    body.zipcode = blankOr(body.zipcode, saved)
    body.country = trimmedOrNull(body.country) || valueOrBlank(country, saved)
  } else if (saved && body.address == null && trimmedOrNull(saved.address) && sameOrganiser(saved, cid, ocname)) {
    body.address = saved.address
    body.city = body.city == null ? saved.city : blankOr(body.city, saved)
    body.zipcode = body.zipcode == null ? saved.zipcode : blankOr(body.zipcode, saved)
    body.country = valueOrBlank(body.country == null ? (saved.country || country) : (trimmedOrNull(body.country) || saved.country || country), saved)
  } else {
    body.address = valueOrBlank(address, saved)
    body.city = valueOrBlank(city, saved)
    body.zipcode = valueOrBlank(zipcode, saved)
    body.country = valueOrBlank(country, saved)
  }
}

// 修改時查不到主辦單位：不採用刊登端送來、沒核實的主辦（cid／ocname／contact 改回資料庫原本的），
// 地點跟著原主辦：有送非空地址用送的，沒送就四欄都用資料庫原本的（不會變成「新主辦名稱＋舊主辦地址」）。
export function keepSavedOrganiser (body, saved) {
  body.cid = saved.cid
  body.ocname = saved.ocname
  body.contact = saved.contact
  const venueAddress = trimmedOrNull(body.address)
  if (venueAddress) {
    body.address = venueAddress
    body.city = blankOr(body.city, saved)
    body.zipcode = blankOr(body.zipcode, saved)
    body.country = trimmedOrNull(body.country) || valueOrBlank(saved.country, saved)
  } else {
    body.address = saved.address
    body.city = saved.city
    body.zipcode = saved.zipcode
    body.country = saved.country
  }
}

// 主辦單位：有 ocname 查教會名錄，沒有就用 uid 的會員資料。查不到照舊不擋發文（錯誤吞掉）；
// 修改時查不到就維持原主辦與原地點（keepSavedOrganiser）。
function *fillOrganiser (body, uid, saved) {
  try {
    let org
    if (body.ocname) {
      const o = isNumber(body.ocname)
        ? yield fetchOrgDataByCid(body.ocname)
        : yield fetchOrgData(body.ocname)
      org = { cid: o.oid, ocname: o.ocname, contact: o.cname, zipcode: o.zipcode, country: o.country, city: o.city, address: o.address }
    } else {
      org = yield UsersInfo.load(uid)
    }
    applyOrganiser(body, org, saved)
  } catch (err) {
    debug('dev')('organiser lookup failed: ' + ((err && err.message) || err))
    if (saved) keepSavedOrganiser(body, saved)
    // 新增時查不到：刊登端帶的 cid 沒核實，不存（不然可以把活動掛到任何名錄教會底下）；ocname 照舊存刊登端填的
    else delete body.cid
  }
}

/* eslint-disable max-len */
export default new Resource('posts', {
  // GET /posts
  index: function *(next) {
    const body = queryType.parseObject(this.request.query)
    const rule = {
      cprop: { type: 'number', required: false },
      offset: { type: 'number', required: false },
      limit: { type: 'number', required: false },
      start: { type: 'number', required: false },
      end: { type: 'number', required: false },
      user: { type: 'string', required: false },
      type: { type: 'number', required: false },
      nocontent: { type: 'bool', required: false }
    }
    const errors = validate(rule, body)
    if (errors) {
      this.type = 'json'
      this.status = 200
      this.body = { errors: errors }
      return
    }

    const { cprop, offset, limit, start, end, user, type, nocontent } = body
    let data = []
    if (!user) {
      if (!isFinite(+cprop)) {
        if (!type) {
          data = !start
          ? yield Post.list(offset, limit)
          : yield Post.fetch(offset, limit, start, end)
        } else {
          data = yield Post.listWithType(type, offset, limit)
        }
      } else {
        data = yield Post.listWithCprop(cprop, offset, limit, nocontent)
      }
    } else {
      const uid = hashids.decode(user)
      data = !start
        ? yield Post.listWithUser(offset, limit, uid)
        : yield Post.fetchWithUser(offset, limit, start, end, uid)
    }

    this.body = hashids.encodeJson(data)
  },
  // POST /posts
  create: [ RestAuth, function *(next) {
    const body = yield parse(this)
    const rule = {
      uid: { type: 'string' },
      type: { type: 'string' },
      prop: { type: 'string' },
      startDate: { type: 'int' },
      endDate: { type: 'int' },
      openDate: { type: 'int', required: false },
      closeDate: { type: 'int', required: false },
      dateType: { type: 'int', required: false },
      title: { type: 'string' },
      content: { type: 'string' },
      lat: { type: 'number', required: false },
      lng: { type: 'number', required: false },
      place: { type: 'string', required: false },
      file: {
        required: false,
        type: 'array',
        itemType: 'string',
        rule: { type: 'string', allowEmpty: true }
      },
      url: {
        required: false,
        type: 'url'
      },
      ocname: { type: 'string', required: false, allowEmpty: true },
      ...VENUE_RULES
    }
    const errors = validate(rule, body)
    if (errors) {
      this.type = 'json'
      this.status = 200
      this.body = { errors: errors }
      return
    }

    try {
      body.uid = hashids.decode(body.uid)

      if (body.uid !== +this.user.id) {
        throw new Error('user check failed')
      }

      body.startDate = moment(body.startDate).format()
      body.endDate = moment(body.endDate).format()
      if (!body.openDate) {
        body.openDate = body.startDate
      } else {
        body.openDate = moment(body.openDate).format()
      }
      if (!body.closeDate) {
        body.closeDate = body.endDate
      } else {
        body.closeDate = moment(body.closeDate).endOf('day').format()
      }

      body.file = JSON.stringify(body.file)

      yield* fillOrganiser(body, +this.user.id)

      const post = yield Post.create(body)

      if (post.id && body.lat && body.lng) {
        try {
          yield Location.create(post.id, {
            geometry: [body.lng , body.lat]
          })
        } catch (err) {debug('dev')('Database ERROR: create geometry, postgres ONLY')}
      }

      this.type = 'json'
      this.status = 201
      this.body = hashids.encodeJson(post)
    } catch (err) {
      this.type = 'json'
      this.status = 403
      this.body = err
    }
  }],
  // GET /posts/:post
  show: function *(next) {
    try {
      const post = yield Post.load(this.params.post)

      if (!isEmpty(post)) {
        this.type = 'json'
        this.status = 200
        this.body = hashids.encodeJson(post)
      } else {
        this.type = 'json'
        this.status = 404
      }
    } catch (err) {
      this.type = 'json'
      this.status = 403
    }
  },
  // GET /posts/:post/edit
  edit: function *(next) {
    this.body = 'post'
  },
  // PUT /posts/:post
  update: [ RestAuth, function *(next) {
    const body = yield parse(this)

    const rule = {
      uid: { type: 'string' },
      type: { type: 'string' },
      prop: { type: 'string' },
      startDate: { type: 'int' },
      endDate: { type: 'int' },
      openDate: { type: 'int', required: false },
      closeDate: { type: 'int', required: false },
      dateType: { type: 'int', required: false },
      title: { type: 'string' },
      content: { type: 'string' },
      lat: { type: 'number', required: false },
      lng: { type: 'number', required: false },
      place: { type: 'string', required: false },
      file: {
        required: false,
        type: 'array',
        itemType: 'string',
        rule: { type: 'string', allowEmpty: true }
      },
      url: {
        required: false,
        type: 'url'
      },
      ocname: { type: 'string', required: false, allowEmpty: true },
      ...VENUE_RULES
    }
    const errors = validate(rule, body)
    if (errors) {
      this.type = 'json'
      this.status = 200
      this.body = errors
      return
    }

    try {
      const saved = yield Post.load(this.params.post)
      if (!this.info.isAdmin) {
        if (saved.uid !== +this.user.id) {
          throw new Error('user check failed')
        }
      }
      body.uid = saved.uid

      body.startDate = moment(body.startDate).format()
      body.endDate = moment(body.endDate).format()

      if (typeof body.openDate === 'undefined') {
        body.openDate = body.startDate
      } else {
        body.openDate = moment(body.openDate).format()
      }

      if (typeof body.closeDate === 'undefined') {
        body.closeDate = body.endDate
      } else {
        body.closeDate = moment(body.closeDate)
          .endOf('day').format()
      }

      body.file = JSON.stringify(body.file)

      yield* fillOrganiser(body, body.uid, saved)

      const post = yield Post.update(this.params.post, body)

      if (post.id && body.lat && body.lng) {
        try {
          yield Location.createOrUpdate(post.id, {
            geometry: [body.lng , body.lat]
          })
        } catch (err) {debug('dev')('Database ERROR: update geometry, postgres ONLY')}
      }

      this.type = 'json'
      this.status = 201
      this.body = hashids.encodeJson(post)
    } catch (err) {
      this.type = 'json'
      this.status = 403
      this.body = err
    }
  }],
  // DELETE /posts/:post
  destroy: [ RestAuth, function *(next) {
    try {
      const body = yield Post.load(this.params.post)
      if (body.uid !== +this.user.id) {
        throw new Error('user check failed')
      }

      const post = yield Post.destroy(this.params.post)

      if (post.id) {
        try {
          yield Location.destroy(post.id)
        } catch (err) {debug('dev')('Database ERROR: destroy geometry, postgres ONLY')}
      }

      this.type = 'json'
      this.status = 200
      this.body = hashids.encodeJson(post)
    } catch (err) {
      this.type = 'json'
      this.status = 200
      this.body = err
    }
  }]
})

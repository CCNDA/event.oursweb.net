import Resource from 'koa-resource-router'
import validate from 'parameter'
import parse from 'co-body'
import hashids from 'src/shared/utils/hashids-plus'
import RestAuth from 'src/server/passport/auth/rest-auth-admin' // 後台一律要管理者的 token（2026-12-03）
import db from 'src/server/db'
import queryType from 'query-types'
import { each } from 'lodash'
import co from 'co'

const Post = db.posts

export default new Resource('posts', {
  index: [ RestAuth, function *(next) {
    const body = queryType.parseObject(this.request.query)
    const rule = {
      offset: { type: 'number', required: false },
      limit: { type: 'number', required: false },
      start: { type: 'number', required: false },
      end: { type: 'number', required: false },
      status: { type: 'number', required: false }
    }
    const errors = validate(rule, body)
    if (errors) {
      this.type = 'json'
      this.status = 200
      this.body = { errors: errors }
      return
    }

    const { offset, limit, start, end, keyword, status } = body

    let data
    if (!!keyword) {
      data = yield Post.searchWithCount(keyword, status, offset, limit)
    } else {
      data = !start
        ? yield Post.listAllWithCount(offset, limit, status)
        : yield Post.fetchWithCount(offset, limit, start, end, status)
    }

    this.body = hashids.encodeJson(data)
  }],
  create: [ RestAuth, function *(next) {
    const body = this.request.body
    const rule = {
      spam: {
        type: 'array',
        itemType: 'string',
        rule: { type: 'string', allowEmpty: false }
      },
      type: { type: 'string' }
    }
    const errors = validate(rule, body)
    if (errors) {
      this.type = 'json'
      this.status = 200
      this.body = { errors: errors }
      return
    }
    // updateAll
    try {
      each(body.spam, function (hid) {
        co(function* () {
          const id = hashids.decode(hid)
          const _body = {
            status: (body.type === 'spam') ? 1 : 0
          }
          yield Post.update(id, _body)
        })
      })

      this.type = 'json'
      this.status = 201
      this.body = { done: true }
    } catch (err) {
      this.type = 'json'
      this.status = 403
      this.body = err
    }
  }],
  // 後台 PUT 明確關掉（小布 12/24 審 907878e，選甲）：
  //   沒有任何畫面呼叫它（PostActions.js 只打 GET 列表與 POST 垃圾標記），而且 2016 起就壞
  //   （用 moment／UsersInfo 卻沒 import，一律 403），也是整包寫入、管理者可把活動改掛到任何 uid。
  //   不要「修好」它：要後台改活動，另開票照白名單欄位重寫，並同步 locations（Location.syncPost）。
  //   tests/admin-post-put-disabled-test.js 釘住這個決定。
  update: [ function *() {
    // Allow 空白＝這個網址沒有可用的方法（GET／POST 是 /posts 集合的，不是 /posts/:hid 的；RFC 9110 15.5.6 允許空值）
    this.set('Allow', '')
    this.type = 'json'
    this.status = 405
    this.body = { error: 'admin post update is disabled' }
  }]
})

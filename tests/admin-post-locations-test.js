// 後台修改活動（PUT /api/admin/v1/posts/:hid）也要同步 locations（附近清單只查那張表）
// 小布 12/24 審 64a3e18 時發現：後台 PUT 收 lat／lng 但存完沒呼叫 Location.syncPost，管理者改位置後附近清單停在舊位置。
// 跑法：make test-spec（NODE_ENV=test，SQLite；syncPost 換成替身記錄呼叫）
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import bodyParser from 'koa-bodyparser'
import supertest from 'supertest'
import bcrypt from 'co-bcryptjs'
import models from 'src/server/db/models'
import db from 'src/server/db'
import jwtAuth from 'src/server/passport/local-jwt'
import adminServices from 'src/server/services/admin'
import jwtHelper from 'src/server/jwt-helper'
import hashids from 'src/shared/utils/hashids-plus'

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

function *hashOf (pw) {
  const salt = yield bcrypt.genSalt(4)
  return yield bcrypt.hash(pw, salt)
}

describe('locations：後台修改活動也要同步', function () {
  const Loc = db.locations
  const origSync = Loc.syncPost
  let server
  let calls
  let admin
  let member

  function buildApp () {
    const app = koa()
    app.use(bodyParser())
    app.use(mount('/api/admin/v1', jwtAuth.initialize()))
    app.use(mount('/api/admin/v1', adminServices.v1))
    return app.listen()
  }

  const adminToken = () => 'JWT ' + jwtHelper({ id: admin.id, email: admin.email }, true)

  const payload = (extra) => Object.assign({
    uid: hashids.encode(member.id),
    type: '1',
    prop: '1',
    startDate: Date.parse('2027-01-10T10:00:00+08:00'),
    endDate: Date.parse('2027-01-10T12:00:00+08:00'),
    title: '後台改位置',
    content: '內容',
    file: []
  }, extra)

  function *makePost (lat, lng) {
    return yield models.posts.create({ uid: member.id, title: 't', content: 'c', status: 0, lat, lng })
  }

  before(function *() {
    server = buildApp()
  })
  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    admin = yield models.admins.create({ email: 'admin@example.org', name: 'admin', passwd: yield hashOf('secret123'), status: 0 })
    member = yield models.users.create({ email: 'member@example.org', name: 'member', passwd: yield hashOf('secret123'), status: 1 })
    calls = []
    Loc.syncPost = function* (postId, lat, lng) { calls.push([+postId, lat === null ? null : +lat, lng === null ? null : +lng]); return 'ok' }
  })
  afterEach(function () { Loc.syncPost = origSync })
  after(function () { server.close() })

  it('管理者改經緯度 → 用存檔後的經緯度同步 locations', function *() {
    const post = yield makePost(25.0, 121.0)
    const res = yield call(supertest(server).put('/api/admin/v1/posts/' + hashids.encode(post.id)).set('Authorization', adminToken())
      .send(payload({ lat: 24.1477, lng: 120.6736 })))
    expect(res.status, JSON.stringify(res.body) + ' ' + res.text).to.equal(201)
    expect(calls).to.deep.equal([[post.id, 24.1477, 120.6736]])
  })

  it('管理者沒帶經緯度（只改文字）→ 用原本存的經緯度同步，位置不被清掉', function *() {
    const post = yield makePost(25.0478, 121.517)
    const res = yield call(supertest(server).put('/api/admin/v1/posts/' + hashids.encode(post.id)).set('Authorization', adminToken())
      .send(payload({ title: '只改標題' })))
    expect(res.status).to.equal(201)
    expect(calls).to.deep.equal([[post.id, 25.0478, 121.517]])
  })

  it('同步失敗 → 活動照樣存好（201），錯誤寫進 log', function *() {
    Loc.syncPost = function* () { throw new Error('boom') }
    const post = yield makePost(25.0, 121.0)
    const origErr = console.error
    const logged = []
    console.error = function () { logged.push(Array.prototype.join.call(arguments, ' ')) }
    let res
    try {
      res = yield call(supertest(server).put('/api/admin/v1/posts/' + hashids.encode(post.id)).set('Authorization', adminToken())
        .send(payload({ lat: 24.0, lng: 120.0 })))
    } finally {
      console.error = origErr
    }
    expect(res.status).to.equal(201)
    expect((yield models.posts.findByPk(post.id)).lat).to.equal(24.0)
    expect(logged.join('\n')).to.contain('[locations] 後台修改活動更新地點失敗 post#' + post.id)
  })

  it('後台 PUT 真的會存（以前 moment 沒 import，一律 403）', function *() {
    const post = yield makePost(25.0, 121.0)
    const res = yield call(supertest(server).put('/api/admin/v1/posts/' + hashids.encode(post.id)).set('Authorization', adminToken())
      .send(payload({ title: '後台改過的標題' })))
    expect(res.status).to.equal(201)
    const saved = yield models.posts.findByPk(post.id)
    expect(saved.title).to.equal('後台改過的標題')
    expect(saved.uid).to.equal(member.id)
  })

  it('驗證失敗（經緯度不是數字）→ 不存、不同步', function *() {
    const post = yield makePost(25.0, 121.0)
    yield call(supertest(server).put('/api/admin/v1/posts/' + hashids.encode(post.id)).set('Authorization', adminToken())
      .send(payload({ lat: 'abc', lng: 120.0 })))
    expect(calls).to.deep.equal([])
    expect((yield models.posts.findByPk(post.id)).lat).to.equal(25.0)
  })
})

// 附近清單漏掉近年活動：locations 從 2025-06-22 起沒再寫入（Asana 1221771790161214）
// 原因：2025-06-23 a646814 把 validations 改成 validate，驗證拿到的是 set() 包好的 GeoJSON Point（物件），
// 一律判「Must be an array with a coordinate」，錯誤又被 posts.js 吞掉。
// 跑法：make test-spec（NODE_ENV=test，SQLite；PostGIS 那段用替身，實際寫入在 cora-lab PostGIS 副本另外驗）
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import supertest from 'supertest'
import bcrypt from 'co-bcryptjs'
import models from 'src/server/db/models'
import db from 'src/server/db'
import jwtAuth from 'src/server/passport/local-jwt'
import services from 'src/server/services'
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

function validates (geometry) {
  return models.locations.build({ postId: 1, geometry }).validate().then(() => true, () => false)
}

describe('locations：模型驗證（set() 包成 GeoJSON 之後）', function () {
  it('[lng, lat] 數字 → 通過（修正前一律失敗）', function *() {
    expect(yield validates([121.5170, 25.0478])).to.equal(true)
  })
  it('null → 通過', function *() {
    expect(yield validates(null)).to.equal(true)
  })
  it('只有一個數、三個數、字串、NaN → 不通過', function *() {
    expect(yield validates([121.5])).to.equal(false)
    expect(yield validates([121.5, 25, 3])).to.equal(false)
    expect(yield validates(['121.5', '25'])).to.equal(false)
    expect(yield validates([NaN, 25])).to.equal(false)
  })
})

describe('locations：pointFrom（活動 lat/lng → [lng, lat]）', function () {
  const pointFrom = db.locations.pointFrom
  it('一般經緯度 → [lng, lat]；字串數字也收', function () {
    expect(pointFrom(25.0478, 121.517)).to.deep.equal([121.517, 25.0478])
    expect(pointFrom('25.0478', '121.517')).to.deep.equal([121.517, 25.0478])
  })
  it('缺值、空字串、非數字、超出範圍、(0, 0) → null', function () {
    ;[[null, 121], [25, undefined], ['', 121], ['abc', 121], [91, 121], [25, 181], [-91, 0], [0, 0]].forEach(([a, b]) => {
      expect(pointFrom(a, b), JSON.stringify([a, b])).to.equal(null)
    })
  })
})

describe('locations：syncPost', function () {
  const Loc = db.locations
  const origCou = Loc.createOrUpdate
  const origDialect = models.sequelize.options.dialect
  let calls

  beforeEach(function () {
    calls = []
    Loc.createOrUpdate = function* (postId, info) { calls.push([postId, info.geometry]); return { postId } }
  })
  afterEach(function () {
    Loc.createOrUpdate = origCou
    models.sequelize.options.dialect = origDialect
  })

  it('不是 postgres（SQLite 開發）→ skip，不寫', function *() {
    expect(yield Loc.syncPost(7, 25, 121)).to.equal('skip')
    expect(calls).to.deep.equal([])
  })
  it('postgres＋有效經緯度 → createOrUpdate(post, [lng, lat])', function *() {
    models.sequelize.options.dialect = 'postgres'
    yield Loc.syncPost(7, 25.0478, 121.517)
    expect(calls).to.deep.equal([[7, [121.517, 25.0478]]])
  })
  it('postgres＋沒有經緯度 → skip', function *() {
    models.sequelize.options.dialect = 'postgres'
    expect(yield Loc.syncPost(7, null, null)).to.equal('skip')
    expect(calls).to.deep.equal([])
  })
  it('destroy：沒有 locations 列 → 回 null，不丟錯', function *() {
    yield models.sequelize.sync({ force: true })
    expect(yield Loc.destroy(12345)).to.equal(null)
  })
})

describe('locations：寫入點（會員新增、修改都要同步）', function () {
  const Loc = db.locations
  const origSync = Loc.syncPost
  let server
  let calls
  let member

  function buildApp () {
    const app = koa()
    app.use(mount('/api/v1', jwtAuth.initialize()))
    app.use(mount('/api/v1', services.v1))
    return app.listen()
  }

  const payload = (extra) => Object.assign({
    uid: hashids.encode(member.id),
    type: '1',
    prop: '1',
    startDate: Date.parse('2027-01-10T10:00:00+08:00'),
    endDate: Date.parse('2027-01-10T12:00:00+08:00'),
    title: '附近測試',
    content: '內容',
    file: []
  }, extra)

  before(function *() {
    server = buildApp()
  })
  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    member = yield models.users.create({ email: 'member@example.org', name: 'member', passwd: yield hashOf('secret123'), status: 1 })
    calls = []
    Loc.syncPost = function* (postId, lat, lng) { calls.push([+postId, +lat, +lng]); return 'ok' }
  })
  afterEach(function () { Loc.syncPost = origSync })
  after(function () { server.close() })

  it('會員新增活動（POST /api/v1/posts）帶經緯度 → 同步 locations', function *() {
    const token = 'JWT ' + jwtHelper({ id: member.id, email: member.email }, false)
    const res = yield call(supertest(server).post('/api/v1/posts').set('Authorization', token)
      .send(payload({ lat: 25.0478, lng: 121.517 })))
    expect(res.status).to.equal(201)
    const id = +hashids.decode(res.body.id)
    expect(calls).to.deep.equal([[id, 25.0478, 121.517]])
  })

  it('會員修改活動（PUT /api/v1/posts/:hid）→ 同步 locations', function *() {
    const post = yield models.posts.create({ uid: member.id, title: 't', content: 'c', status: 0 })
    const token = 'JWT ' + jwtHelper({ id: member.id, email: member.email }, false)
    const res = yield call(supertest(server).put('/api/v1/posts/' + hashids.encode(post.id)).set('Authorization', token)
      .send(payload({ lat: 24.1477, lng: 120.6736 })))
    expect(res.status).to.equal(201)
    expect(calls).to.deep.equal([[post.id, 24.1477, 120.6736]])
  })

  it('同步失敗 → 活動照樣存好（201），錯誤寫進 log 而不是吞掉', function *() {
    Loc.syncPost = function* () { throw new Error('boom') }
    const logged = []
    const origErr = console.error
    console.error = function () { logged.push([].slice.call(arguments).join(' ')) }
    let res
    try {
      const token = 'JWT ' + jwtHelper({ id: member.id, email: member.email }, false)
      res = yield call(supertest(server).post('/api/v1/posts').set('Authorization', token)
        .send(payload({ lat: 25.0478, lng: 121.517 })))
    } finally {
      console.error = origErr
    }
    expect(res.status).to.equal(201)
    expect(logged.some((l) => l.indexOf('[locations]') === 0 && l.indexOf('boom') > 0)).to.equal(true)
  })
})

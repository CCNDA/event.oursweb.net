// 後台 PUT /api/admin/v1/posts/:hid 明確關掉（405），釘住這個決定
// 小布 12/24 審 907878e：沒有畫面呼叫、2016 起就壞、整包寫入可改掛 uid → 選甲「關掉，不復活」。
// 這支測試擋的是「哪天又順手補 import 讓它能改活動」：要後台改活動請另開票照白名單欄位重寫，再改這支測試。
// 跑法：make test-spec（NODE_ENV=test，SQLite）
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

describe('後台 PUT 修改活動已關閉（405）', function () {
  const Loc = db.locations
  const origSync = Loc.syncPost
  let server
  let calls
  let admin
  let member
  let other

  function buildApp () {
    const app = koa()
    app.use(bodyParser())
    app.use(mount('/api/admin/v1', jwtAuth.initialize()))
    app.use(mount('/api/admin/v1', adminServices.v1))
    return app.listen()
  }

  const adminToken = () => 'JWT ' + jwtHelper({ id: admin.id, email: admin.email }, true)

  // 驗證會過的完整 payload（以前的規則），外加把活動改掛到別的會員
  const payload = () => ({
    uid: hashids.encode(other.id),
    type: '1',
    prop: '1',
    startDate: Date.parse('2027-01-10T10:00:00+08:00'),
    endDate: Date.parse('2027-01-10T12:00:00+08:00'),
    title: '後台改過的標題',
    content: '內容',
    lat: 24.1477,
    lng: 120.6736,
    file: []
  })

  function *makePost () {
    return yield models.posts.create({ uid: member.id, title: '原標題', content: 'c', status: 0, lat: 25.0, lng: 121.0 })
  }

  function *expectUnchanged (post) {
    const saved = yield models.posts.findByPk(post.id)
    expect(saved.title).to.equal('原標題')
    expect(saved.uid).to.equal(member.id)
    expect(saved.lat).to.equal(25.0)
    expect(calls).to.deep.equal([])
  }

  before(function *() {
    server = buildApp()
  })
  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    admin = yield models.admins.create({ email: 'admin@example.org', name: 'admin', passwd: yield hashOf('secret123'), status: 0 })
    member = yield models.users.create({ email: 'member@example.org', name: 'member', passwd: yield hashOf('secret123'), status: 1 })
    other = yield models.users.create({ email: 'other@example.org', name: 'other', passwd: yield hashOf('secret123'), status: 1 })
    calls = []
    Loc.syncPost = function* (postId) { calls.push(+postId); return 'ok' }
  })
  afterEach(function () { Loc.syncPost = origSync })
  after(function () { server.close() })

  it('管理者 token、payload 完全合法 → 405，活動不變（標題、uid、經緯度）、不動 locations', function *() {
    const post = yield makePost()
    const res = yield call(supertest(server).put('/api/admin/v1/posts/' + hashids.encode(post.id)).set('Authorization', adminToken())
      .send(payload()))
    expect(res.status, res.text).to.equal(405)
    // Allow 是「這個網址」能用的方法：/posts/:hid 只掛 PUT（已關），GET／POST 在 /posts 集合上，所以是空的
    expect(res.headers).to.have.property("allow", "")
    yield expectUnchanged(post)
  })

  it('沒帶 token → 一樣 405、活動不變', function *() {
    const post = yield makePost()
    const res = yield call(supertest(server).put('/api/admin/v1/posts/' + hashids.encode(post.id)).send(payload()))
    expect(res.status).to.equal(405)
    yield expectUnchanged(post)
  })

  it('同一支資源的其他動作沒被關到：管理者 GET 列表仍 200', function *() {
    yield makePost()
    const res = yield call(supertest(server).get('/api/admin/v1/posts').set('Authorization', adminToken()))
    expect(res.status).to.equal(200)
  })
})

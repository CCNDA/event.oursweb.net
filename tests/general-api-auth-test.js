// 一般 API（/api/v1/*）不收管理者 token（rest-auth.js，2026-12-18）
// 跑法：make test-spec（NODE_ENV=test，用 storage/db.test.sqlite，每個測試前清空）
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import supertest from 'supertest'
import bcrypt from 'co-bcryptjs'
import models from 'src/server/db/models'
import jwtAuth from 'src/server/passport/local-jwt'
import services from 'src/server/services'
import jwtHelper from 'src/server/jwt-helper'
import hashids from 'src/shared/utils/hashids-plus'

function buildApp () {
  const app = koa()
  // koa.js 的 bodyParser 掛在 /api/v1 之後，一般 API 自己用 co-body 讀內容，這裡也不掛
  app.use(mount('/api/v1', jwtAuth.initialize()))
  app.use(mount('/api/v1', services.v1))
  return app.listen()
}

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

function *hashOf (pw) {
  const salt = yield bcrypt.genSalt(4)
  return yield bcrypt.hash(pw, salt)
}

describe('一般 API：管理者 token 不能當會員用', function () {
  let server
  let member
  let admin

  before(function *() {
    yield models.sequelize.sync({ force: true })
    server = buildApp()
  })

  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    // 會員 id 1 和管理者 id 1：同一個數字，就是原本會被混淆的情況
    // status 0＝正常會員（1 是後台停用；12/24 起停用會員的 token 不能用）
    member = yield models.users.create({ email: 'member@example.org', name: 'member', passwd: yield hashOf('secret123'), status: 0 })
    admin = yield models.admins.create({ email: 'admin@example.org', name: 'admin', passwd: yield hashOf('secret123'), status: 0 })
    expect(+member.id).to.equal(+admin.id)
  })

  after(function () { server.close() })

  it('管理者 token 打 GET /api/v1/users/<會員 id> → 401', function *() {
    const token = 'JWT ' + jwtHelper({ id: admin.id, email: admin.email }, true)
    const res = yield call(supertest(server).get('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token))
    expect(res.status).to.equal(401)
  })

  it('管理者 token 打 PUT /api/v1/users/<會員 id> → 401，會員名字沒變', function *() {
    const token = 'JWT ' + jwtHelper({ id: admin.id, email: admin.email }, true)
    const res = yield call(supertest(server).put('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token).send({ name: 'hacked' }))
    expect(res.status).to.equal(401)
    const row = yield models.users.findOne({ where: { id: member.id }, raw: true })
    expect(row.name).to.equal('member')
  })

  it('會員自己的 token 打 GET /api/v1/users/<自己> → 200', function *() {
    const token = 'JWT ' + jwtHelper({ id: member.id, email: member.email }, false)
    const res = yield call(supertest(server).get('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token))
    expect(res.status).to.equal(200)
  })

  it('沒帶 token → 401', function *() {
    const res = yield call(supertest(server).get('/api/v1/users/' + hashids.encode(member.id)))
    expect(res.status).to.equal(401)
  })
})

// 會員 API 回應只帶白名單欄位，不可帶 passwd 雜湊、status（services/v1/users.js，2026-12-26）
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

const ALLOWED = ['id', 'email', 'name', 'createdAt', 'updatedAt']
const FORBIDDEN = ['passwd', 'password', 'passwordCheck', 'status', 'hash', 'token', 'deletedAt', 'deleted_at', 'recaptcha']

function buildApp () {
  const app = koa()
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

function expectWhitelisted (body) {
  const keys = Object.keys(body)
  FORBIDDEN.forEach(k => expect(keys, k).to.not.include(k))
  keys.forEach(k => expect(ALLOWED, k).to.include(k))
  expect(JSON.stringify(body)).to.not.match(/\$2[aby]\$/)
}

describe('會員 API 回應只帶白名單欄位', function () {
  let server
  let member
  let token

  before(function *() {
    yield models.sequelize.sync({ force: true })
    server = buildApp()
  })

  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    member = yield models.users.create({ email: 'm@example.org', name: 'm', passwd: yield hashOf('secret123'), status: 0 })
    token = 'JWT ' + jwtHelper({ id: member.id, email: member.email }, false)
  })

  after(function () { server.close() })

  it('建立帳號 POST /users：有 email、沒有 passwd／status', function *() {
    const res = yield call(supertest(server).post('/api/v1/users').send({ email: 'new@example.org', name: 'n', password: 'secret123', passwordCheck: 'secret123', recaptcha: 'x' }))
    expect(res.status).to.equal(201)
    expect(res.body.email).to.equal('new@example.org')
    expectWhitelisted(res.body)
  })

  it('讀自己 GET /users/:id：有 email、id 是編碼過的、沒有 passwd／status', function *() {
    const res = yield call(supertest(server).get('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token))
    expect(res.status).to.equal(200)
    expect(res.body.email).to.equal('m@example.org')
    expect(res.body.id).to.equal(hashids.encode(member.id))
    expectWhitelisted(res.body)
  })

  it('改自己 PUT /users/:id：有 email、沒有 passwd／status', function *() {
    const res = yield call(supertest(server).put('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token).send({ name: 'm2', password: 'newpass456', passwordCheck: 'newpass456' }))
    expect(res.status).to.equal(201)
    expect(res.body.email).to.equal('m@example.org')
    expect(res.body.name).to.equal('m2')
    expectWhitelisted(res.body)
  })

  it('刪自己 DELETE /users/:id：回應也沒有 passwd／status', function *() {
    const res = yield call(supertest(server).delete('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token))
    expect(res.status).to.equal(200)
    expectWhitelisted(res.body)
  })
})

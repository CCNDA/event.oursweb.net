// 會員改自己資料只收 name、password（services/v1/users.js，2026-12-24）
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

describe('會員改自己資料：只收名字和密碼', function () {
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

  function *row () {
    return yield models.users.findOne({ where: { id: member.id }, raw: true })
  }

  it('送 status 不會改到自己的狀態，名字照改', function *() {
    const res = yield call(supertest(server).put('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token).send({ name: 'm2', status: 2, password: 'secret123', passwordCheck: 'secret123' }))
    expect(res.status).to.equal(201)
    const r = yield* row()
    expect(r.name).to.equal('m2')
    expect(r.status).to.equal(0)
  })

  it('另外送 passwd 明文不會寫進 passwd 欄，密碼照 password 雜湊', function *() {
    // 驗證規則要求帶 password；帶了 password 時 passwd 由它雜湊產生，另外送的 passwd 不能蓋過去
    const res = yield call(supertest(server).put('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token).send({ name: 'm', password: 'secret123', passwordCheck: 'secret123', passwd: 'plain-text' }))
    expect(res.status).to.equal(201)
    const r = yield* row()
    expect(r.passwd).to.not.equal('plain-text')
    expect(yield bcrypt.compare('secret123', r.passwd)).to.equal(true)
  })

  it('用 password＋passwordCheck 改密碼照常可以', function *() {
    const res = yield call(supertest(server).put('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token).send({ password: 'newpass456', passwordCheck: 'newpass456' }))
    expect(res.status).to.equal(201)
    const r = yield* row()
    expect(yield bcrypt.compare('newpass456', r.passwd)).to.equal(true)
  })

  it('被後台停用的會員拿原本的 token 打自己的資料 → 401', function *() {
    yield models.users.update({ status: 1 }, { where: { id: member.id } })
    const res = yield call(supertest(server).get('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token))
    expect(res.status).to.equal(401)
  })

  it('被停用的會員送 status 0 也解除不了停用', function *() {
    yield models.users.update({ status: 1 }, { where: { id: member.id } })
    yield call(supertest(server).put('/api/v1/users/' + hashids.encode(member.id)).set('Authorization', token).send({ status: 0, password: 'secret123', passwordCheck: 'secret123' }))
    const r = yield* row()
    expect(r.status).to.equal(1)
  })
})

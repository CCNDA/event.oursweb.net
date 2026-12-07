// 後台管理者指定／取消（/api/admin/v1/admins）的權限與保護
// 跑法：make test-spec（NODE_ENV=test，用 storage/db.test.sqlite，每個測試前清空）
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import bodyParser from 'koa-bodyparser'
import supertest from 'supertest'
import bcrypt from 'co-bcryptjs'
import models from 'src/server/db/models'
import jwtAuth from 'src/server/passport/local-jwt'
import adminServices from 'src/server/services/admin'
import jwtHelper from 'src/server/jwt-helper'
import hashids from 'src/shared/utils/hashids-plus'
import checkRemoval from 'src/server/services/admin/v1/admin-guard'

function buildApp () {
  const app = koa()
  app.use(bodyParser())
  app.use(mount('/api/admin/v1', jwtAuth.initialize()))
  app.use(mount('/api/admin/v1', adminServices.v1))
  return app.listen()
}

function *makeAdmin (email, status = 0) {
  const salt = yield bcrypt.genSalt(4)
  const passwd = yield bcrypt.hash('secret123', salt)
  return yield models.admins.create({ email, name: email, passwd, status })
}

function tokenOf (admin, isAdmin = true) {
  return 'JWT ' + jwtHelper({ id: admin.id, email: admin.email }, isAdmin)
}

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

function *statusOf (email) {
  const row = yield models.admins.findOne({ where: { email }, paranoid: false })
  return row ? row.status : null
}

describe('admin: 指定／取消管理者', function () {
  let server
  let a
  let b

  before(function *() {
    yield models.sequelize.sync({ force: true })
    server = buildApp()
  })

  after(function () {
    server.close()
  })

  beforeEach(function *() {
    yield models.admins.destroy({ where: {}, force: true })
    yield models.users.destroy({ where: {}, force: true })
    a = yield makeAdmin('a@example.com')
    b = yield makeAdmin('b@example.com')
  })

  it('管理者可以新增另一位管理者', function *() {
    const res = yield call(supertest(server).post('/api/admin/v1/admins')
      .set('Authorization', tokenOf(a))
      .send({ email: 'c@example.com', password: 'secret123' }))
    expect(res.status).to.equal(201)
    expect(yield statusOf('c@example.com')).to.equal(0)
  })

  it('管理者可以停用、恢復、刪除另一位管理者', function *() {
    const hidB = hashids.encode(b.id)
    let res = yield call(supertest(server).post('/api/admin/v1/admins')
      .set('Authorization', tokenOf(a))
      .send({ blocked: [ hidB ], type: 'blocked' }))
    expect(res.status).to.equal(201)
    expect(yield statusOf('b@example.com')).to.equal(1)

    res = yield call(supertest(server).post('/api/admin/v1/admins')
      .set('Authorization', tokenOf(a))
      .send({ blocked: [ hidB ], type: 'unblocked' }))
    expect(res.status).to.equal(201)
    expect(yield statusOf('b@example.com')).to.equal(0)

    res = yield call(supertest(server).del('/api/admin/v1/admins/' + hidB)
      .set('Authorization', tokenOf(a)))
    expect(res.status).to.equal(200)
    expect(yield statusOf('b@example.com')).to.equal(null)
  })

  it('一般會員的 token 不能新增、停用、刪除管理者', function *() {
    const member = yield models.users.create({ email: 'm@example.com', name: 'm', status: 0 })
    const memberToken = tokenOf(member, false)
    const hidB = hashids.encode(b.id)

    let res = yield call(supertest(server).post('/api/admin/v1/admins')
      .set('Authorization', memberToken)
      .send({ email: 'evil@example.com', password: 'secret123' }))
    expect(res.status).to.equal(401)
    expect(yield statusOf('evil@example.com')).to.equal(null)

    res = yield call(supertest(server).post('/api/admin/v1/admins')
      .set('Authorization', memberToken)
      .send({ blocked: [ hidB ], type: 'blocked' }))
    expect(res.status).to.equal(401)

    res = yield call(supertest(server).del('/api/admin/v1/admins/' + hidB)
      .set('Authorization', memberToken))
    expect(res.status).to.equal(401)
    expect(yield statusOf('b@example.com')).to.equal(0)
  })

  it('不能停用自己（清單停用）', function *() {
    const res = yield call(supertest(server).post('/api/admin/v1/admins')
      .set('Authorization', tokenOf(a))
      .send({ blocked: [ hashids.encode(a.id), hashids.encode(b.id) ], type: 'blocked' }))
    expect(res.status).to.equal(403)
    // 整批都不動
    expect(yield statusOf('a@example.com')).to.equal(0)
    expect(yield statusOf('b@example.com')).to.equal(0)
  })

  it('不能用 PUT status 停用自己', function *() {
    const res = yield call(supertest(server).put('/api/admin/v1/admins/' + hashids.encode(a.id))
      .set('Authorization', tokenOf(a))
      .send({ status: 1 }))
    expect(res.status).to.equal(403)
    expect(yield statusOf('a@example.com')).to.equal(0)
  })

  it('不能刪除自己', function *() {
    const res = yield call(supertest(server).del('/api/admin/v1/admins/' + hashids.encode(a.id))
      .set('Authorization', tokenOf(a)))
    expect(res.status).to.equal(403)
    expect(yield statusOf('a@example.com')).to.equal(0)
  })

  it('最後一位管理者不能被停用或刪除', function *() {
    yield models.admins.destroy({ where: { id: b.id }, force: true })
    let res = yield call(supertest(server).post('/api/admin/v1/admins')
      .set('Authorization', tokenOf(a))
      .send({ blocked: [ hashids.encode(a.id) ], type: 'blocked' }))
    expect(res.status).to.equal(403)
    res = yield call(supertest(server).del('/api/admin/v1/admins/' + hashids.encode(a.id))
      .set('Authorization', tokenOf(a)))
    expect(res.status).to.equal(403)
    expect(yield statusOf('a@example.com')).to.equal(0)
  })

  it('檢查規則：停用後會沒有能登入的管理者就拒絕（不論是誰做的）', function *() {
    // 經過 API 時操作者自己一定是啟用中，所以這條只會在「停用自己」時碰到；
    // 這裡直接測規則本身，防止日後改了自己的判斷就失守。
    yield models.admins.update({ status: 1 }, { where: { id: a.id } })
    const target = yield models.admins.findOne({ where: { id: b.id }, raw: true })
    expect(yield* checkRemoval({ id: 0 }, [ target ])).to.equal('至少要留一位能登入的管理者')
    // 停用已經停用的人（刪除停用名單裡的人）不影響
    const disabled = yield models.admins.findOne({ where: { id: a.id }, raw: true })
    expect(yield* checkRemoval({ id: b.id }, [ disabled ])).to.equal(null)
  })
})

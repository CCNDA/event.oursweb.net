// 後台管理者指定／取消（/api/admin/v1/admins）的權限與保護
// 跑法：make test-spec（NODE_ENV=test，用 storage/db.test.sqlite，每個測試前清空）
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

function *passwdOf (email) {
  const row = yield models.admins.findOne({ where: { email }, raw: true })
  return row.passwd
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
    expect(res.body.errors[0].message).to.equal('不能停用或刪除自己')
    // 整批都不動
    expect(yield statusOf('a@example.com')).to.equal(0)
    expect(yield statusOf('b@example.com')).to.equal(0)
  })

  it('不能用 PUT status 停用自己', function *() {
    const res = yield call(supertest(server).put('/api/admin/v1/admins/' + hashids.encode(a.id))
      .set('Authorization', tokenOf(a))
      .send({ status: 1 }))
    expect(res.status).to.equal(403)
    expect(res.body.errors[0].message).to.equal('不能停用或刪除自己')
    expect(yield statusOf('a@example.com')).to.equal(0)
  })

  it('不能刪除自己', function *() {
    const res = yield call(supertest(server).del('/api/admin/v1/admins/' + hashids.encode(a.id))
      .set('Authorization', tokenOf(a)))
    expect(res.status).to.equal(403)
    expect(res.body.errors[0].message).to.equal('不能停用或刪除自己')
    expect(yield statusOf('a@example.com')).to.equal(0)
  })

  // 經過 API 走不到「最後一位」那條分支：後台 API 要求操作者本人是啟用中的管理者（rest-auth-admin），
  // 所以啟用人數至少有操作者自己；要讓人數歸 0，目標就一定包含操作者自己，而「不能停用或刪除自己」先擋。
  // 這條只確認最後一位想停用／刪除自己時被擋、而且擋的原因是「自己」；「最後一位」規則本身在下面的單元測試。
  it('最後一位管理者想停用／刪除自己：被擋（原因是「不能停用或刪除自己」）', function *() {
    yield models.admins.destroy({ where: { id: b.id }, force: true })
    let res = yield call(supertest(server).post('/api/admin/v1/admins')
      .set('Authorization', tokenOf(a))
      .send({ blocked: [ hashids.encode(a.id) ], type: 'blocked' }))
    expect(res.status).to.equal(403)
    expect(res.body.errors[0].message).to.equal('不能停用或刪除自己')
    res = yield call(supertest(server).del('/api/admin/v1/admins/' + hashids.encode(a.id))
      .set('Authorization', tokenOf(a)))
    expect(res.status).to.equal(403)
    expect(res.body.errors[0].message).to.equal('不能停用或刪除自己')
    expect(yield statusOf('a@example.com')).to.equal(0)
  })

  it('admin-guard 單元：目標包含所有啟用中的管理者（操作者不在目標裡）→「至少要留一位」', function *() {
    const rows = yield models.admins.findAll({ raw: true })
    expect(rows.length).to.equal(2)
    expect(yield* checkRemoval({ id: 999 }, rows)).to.equal('至少要留一位能登入的管理者')
    // 留一位就可以
    expect(yield* checkRemoval({ id: 999 }, [ rows[0] ])).to.equal(null)
  })

  it('PUT 直接帶 passwd 不會寫進資料庫', function *() {
    const before = yield* passwdOf('b@example.com')
    const res = yield call(supertest(server).put('/api/admin/v1/admins/' + hashids.encode(b.id))
      .set('Authorization', tokenOf(a))
      .send({ passwd: 'plain-text-injected' }))
    expect(res.status).to.not.equal(500)
    expect(yield* passwdOf('b@example.com')).to.equal(before)
  })

  it('PUT 帶 password 會雜湊後存（改密碼照常可用）', function *() {
    const res = yield call(supertest(server).put('/api/admin/v1/admins/' + hashids.encode(b.id))
      .set('Authorization', tokenOf(a))
      .send({ password: 'newpass456' }))
    expect(res.status).to.equal(201)
    const stored = yield* passwdOf('b@example.com')
    expect(stored).to.not.equal('newpass456')
    expect(yield bcrypt.compare('newpass456', stored)).to.equal(true)
  })

  it('PUT 同時帶 passwd 與 password：存的是 password 的雜湊', function *() {
    const res = yield call(supertest(server).put('/api/admin/v1/admins/' + hashids.encode(b.id))
      .set('Authorization', tokenOf(a))
      .send({ passwd: 'plain-text-injected', password: 'newpass789' }))
    expect(res.status).to.equal(201)
    const stored = yield* passwdOf('b@example.com')
    expect(stored).to.not.equal('plain-text-injected')
    expect(yield bcrypt.compare('newpass789', stored)).to.equal(true)
  })

  it('刪除時資料庫出錯：回 500 與固定文字，不把原始錯誤（SQL）放進回應', function *() {
    const orig = db.admins.destroy
    db.admins.destroy = function *() {
      const err = new Error('SQLITE_ERROR: near "DELETE FROM `admins`": syntax error')
      err.name = 'SequelizeDatabaseError'
      err.sql = 'DELETE FROM `admins` WHERE `id` = 2'
      throw err
    }
    let res
    try {
      res = yield call(supertest(server).delete('/api/admin/v1/admins/' + hashids.encode(b.id))
        .set('Authorization', tokenOf(a)))
    } finally {
      db.admins.destroy = orig
    }
    expect(res.status).to.equal(500)
    expect(res.body).to.deep.equal({ errors: [ { message: '刪除失敗，請稍後再試' } ] })
    expect(JSON.stringify(res.body)).to.not.match(/SQL|DELETE FROM|Sequelize/)
    expect(yield statusOf('b@example.com')).to.equal(0)
  })

  // 2026-12-18 大沈審查（票 1221545457963170）：create／show／update 也不可把原始例外放進回應，
  // 內部日誌只記錯誤類別與代碼，不記 message（可能含 SQL 與欄位值）
  function dbError () {
    const err = new Error('SQLITE_ERROR: near "UPDATE `admins` SET `email`=\'leak@example.com\'": syntax error')
    err.name = 'SequelizeDatabaseError'
    err.sql = 'UPDATE `admins` SET `email`=\'leak@example.com\''
    err.parent = { code: 'SQLITE_ERROR' }
    return err
  }

  function *withStub (name, fn, body) {
    const orig = db.admins[name]
    const origErr = console.error
    const logged = []
    db.admins[name] = fn
    console.error = (...args) => { logged.push(args.join(' ')) }
    try {
      return { res: yield body(), logged }
    } finally {
      db.admins[name] = orig
      console.error = origErr
    }
  }

  function expectNoLeak (res, logged) {
    expect(JSON.stringify(res.body)).to.not.match(/SQL|UPDATE|INSERT|SELECT|Sequelize|leak@example\.com/)
    expect(logged.join('\n')).to.not.match(/UPDATE|INSERT|SELECT|leak@example\.com/)
    expect(logged.join('\n')).to.match(/SequelizeDatabaseError SQLITE_ERROR/)
  }

  it('新增時資料庫出錯：回 500 與固定文字，回應與日誌都不含原始錯誤', function *() {
    const { res, logged } = yield* withStub('create', function *() { throw dbError() }, () =>
      call(supertest(server).post('/api/admin/v1/admins')
        .set('Authorization', tokenOf(a))
        .send({ email: 'c@example.com', password: 'secret123' })))
    expect(res.status).to.equal(500)
    expect(res.body).to.deep.equal({ errors: [ { message: '新增失敗，請稍後再試' } ] })
    expectNoLeak(res, logged)
  })

  it('新增重複 Email：回 409 與固定提示（不是原始 Sequelize 錯誤）', function *() {
    const res = yield call(supertest(server).post('/api/admin/v1/admins')
      .set('Authorization', tokenOf(a))
      .send({ email: 'b@example.com', password: 'secret123' }))
    expect(res.status).to.equal(409)
    expect(res.body).to.deep.equal({ errors: [ { message: '這個 Email 已經有管理者使用' } ] })
  })

  it('新增時欄位驗證錯誤照舊回 200＋驗證結果（不受本次修改影響）', function *() {
    const res = yield call(supertest(server).post('/api/admin/v1/admins')
      .set('Authorization', tokenOf(a))
      .send({ email: 'not-an-email', password: 'secret123' }))
    expect(res.status).to.equal(200)
    expect(res.body).to.be.an('array')
    expect(res.body[0].field).to.equal('email')
  })

  it('讀取時資料庫出錯：回 500 與固定文字，回應與日誌都不含原始錯誤', function *() {
    const { res, logged } = yield* withStub('load', function *() { throw dbError() }, () =>
      call(supertest(server).get('/api/admin/v1/admins/' + hashids.encode(a.id))
        .set('Authorization', tokenOf(a))))
    expect(res.status).to.equal(500)
    expect(res.body).to.deep.equal({ errors: [ { message: '讀取失敗，請稍後再試' } ] })
    expectNoLeak(res, logged)
  })

  it('讀取別人的資料：回 404 與固定文字', function *() {
    const res = yield call(supertest(server).get('/api/admin/v1/admins/' + hashids.encode(b.id))
      .set('Authorization', tokenOf(a)))
    expect(res.status).to.equal(404)
    expect(res.body).to.deep.equal({ errors: [ { message: '找不到這位管理者' } ] })
  })

  it('修改時資料庫出錯：回 500 與固定文字，回應與日誌都不含原始錯誤', function *() {
    const { res, logged } = yield* withStub('update', function *() { throw dbError() }, () =>
      call(supertest(server).put('/api/admin/v1/admins/' + hashids.encode(b.id))
        .set('Authorization', tokenOf(a))
        .send({ name: 'bb' })))
    expect(res.status).to.equal(500)
    expect(res.body).to.deep.equal({ errors: [ { message: '更新失敗，請稍後再試' } ] })
    expectNoLeak(res, logged)
  })

  it('刪除時資料庫出錯：日誌只記類別與代碼', function *() {
    const { res, logged } = yield* withStub('destroy', function *() { throw dbError() }, () =>
      call(supertest(server).delete('/api/admin/v1/admins/' + hashids.encode(b.id))
        .set('Authorization', tokenOf(a))))
    expect(res.status).to.equal(500)
    expectNoLeak(res, logged)
  })

  it('批次停用中途失敗：全部復原、回 500', function *() {
    const c = yield makeAdmin('c@example.com')
    const d = yield makeAdmin('d@example.com')
    const orig = db.admins.update
    let calls = 0
    db.admins.update = function *(...args) {
      calls += 1
      if (calls === 2) throw new Error('simulated failure')
      return yield orig(...args)
    }
    let res
    try {
      res = yield call(supertest(server).post('/api/admin/v1/admins')
        .set('Authorization', tokenOf(a))
        .send({ blocked: [ hashids.encode(b.id), hashids.encode(c.id), hashids.encode(d.id) ], type: 'blocked' }))
    } finally {
      db.admins.update = orig
    }
    expect(calls).to.equal(2)
    expect(res.status).to.equal(500)
    expect(res.body.errors[0].message).to.match(/已全部復原/)
    expect(yield statusOf('b@example.com')).to.equal(0)
    expect(yield statusOf('c@example.com')).to.equal(0)
    expect(yield statusOf('d@example.com')).to.equal(0)
  })

  // 2026-12-19 大沈審查附註：復原交易本身也失敗時，不可回「已全部復原」
  it('批次停用中途失敗、復原也失敗：回 500，訊息不說「已全部復原」，日誌不含原始訊息', function *() {
    const c = yield makeAdmin('c@example.com')
    const origUpdate = db.admins.update
    const origTx = models.sequelize.transaction
    const origErr = console.error
    const logged = []
    let calls = 0
    db.admins.update = function *(...args) {
      calls += 1
      if (calls === 2) throw new Error('simulated failure')
      return yield origUpdate(...args)
    }
    models.sequelize.transaction = function () {
      return origTx.apply(this, arguments).then((tx) => {
        const realRollback = tx.rollback.bind(tx)
        tx.rollback = function () {
          return realRollback().then(() => {
            const e = new Error('rollback failed: connection lost UPDATE `admins`')
            e.name = 'SequelizeConnectionError'
            throw e
          })
        }
        return tx
      })
    }
    console.error = (...args) => { logged.push(args.join(' ')) }
    let res
    try {
      res = yield call(supertest(server).post('/api/admin/v1/admins')
        .set('Authorization', tokenOf(a))
        .send({ blocked: [ hashids.encode(b.id), hashids.encode(c.id) ], type: 'blocked' }))
    } finally {
      db.admins.update = origUpdate
      models.sequelize.transaction = origTx
      console.error = origErr
    }
    expect(calls).to.equal(2)
    expect(res.status).to.equal(500)
    expect(res.body.errors[0].message).to.not.match(/已全部復原/)
    expect(res.body.errors[0].message).to.match(/復原也沒有完成/)
    expect(JSON.stringify(res.body)).to.not.match(/rollback|connection lost|UPDATE|Sequelize/)
    expect(logged.join('\n')).to.match(/復原交易也失敗/)
    expect(logged.join('\n')).to.not.match(/connection lost|UPDATE/)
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

  it('完全沒帶 token：列表、新增、修改、刪除都回 401（不是 500）', function *() {
    const hidB = hashids.encode(b.id)
    let res = yield call(supertest(server).get('/api/admin/v1/admins'))
    expect(res.status).to.equal(401)
    res = yield call(supertest(server).post('/api/admin/v1/admins').send({ email: 'x@example.com', password: 'secret123' }))
    expect(res.status).to.equal(401)
    expect(yield statusOf('x@example.com')).to.equal(null)
    res = yield call(supertest(server).put('/api/admin/v1/admins/' + hidB).send({ status: 1 }))
    expect(res.status).to.equal(401)
    res = yield call(supertest(server).del('/api/admin/v1/admins/' + hidB))
    expect(res.status).to.equal(401)
    expect(yield statusOf('b@example.com')).to.equal(0)
  })

  it('標頭不是「JWT 」開頭（Bearer、小寫 jwt）也當沒帶：回 401（不是 500）', function *() {
    for (const h of ['Bearer abc.def.ghi', 'jwt abc.def.ghi']) {
      const res = yield call(supertest(server).get('/api/admin/v1/admins').set('Authorization', h))
      expect(res.status, h).to.equal(401)
    }
  })

  it('完全沒帶 token、但還沒有任何管理者（第一次安裝）：列表照樣放行', function *() {
    yield models.admins.destroy({ where: {}, force: true })
    const res = yield call(supertest(server).get('/api/admin/v1/admins'))
    expect(res.status).to.equal(200)
  })
})

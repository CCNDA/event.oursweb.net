// 後台畫面：管理者停用／恢復／封鎖（刪除）失敗時要跳出後台回的原因，成功才重載清單
// （票 1221230928063141「活動網後台：管理者停用／刪除失敗時畫面沒有錯誤提示」，2026-12-12）
// 做法：起一個只有後台 API 的測試伺服器（同 admins-test），畫面的 action 走真的 superagent 打過去，
// 拿到的是真正的 403／404 回應；Handler 直接 new 出來，把跳提示（alert）和重載清單（handlePageClick）換成記錄器。
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import bodyParser from 'koa-bodyparser'
import request from 'superagent'
import bcrypt from 'co-bcryptjs'
import models from 'src/server/db/models'
import jwtAuth from 'src/server/passport/local-jwt'
import adminServices from 'src/server/services/admin'
import jwtHelper from 'src/server/jwt-helper'
import hashids from 'src/shared/utils/hashids-plus'
import * as AdminActions from 'src/client/admin/actions/AdminActions'
import {
  BLOCK_ADMIN_FAILED,
  DELETE_ADMIN_COMPLETED
} from 'src/client/admin/constants/ActionTypes'
import ConnectedPermissions from 'src/client/admin/components/PermissionsHandler'
import ConnectedDisabled from 'src/client/admin/components/DisabledHandler'

const PermissionsHandler = ConnectedPermissions.WrappedComponent
const DisabledHandler = ConnectedDisabled.WrappedComponent

function *makeAdmin (email, status = 0) {
  const salt = yield bcrypt.genSalt(4)
  const passwd = yield bcrypt.hash('secret123', salt)
  return yield models.admins.create({ email, name: email, passwd, status })
}

function *statusOf (email) {
  const row = yield models.admins.findOne({ where: { email }, paranoid: false })
  return row ? row.status : null
}

// 跟 redux-thunk 一樣：函式就執行，物件就原樣回傳
function makeDispatch () {
  const dispatch = action => (typeof action === 'function' ? action(dispatch, () => ({})) : action)
  return dispatch
}

function makeHandler (Klass, actor) {
  const h = new Klass({
    dispatch: makeDispatch(),
    collect: { limit: 8, keyword: '' },
    auth: { user: { id: hashids.encode(actor.id) } }
  })
  h.alerts = []
  h.reloads = 0
  // 封鎖前的「您確定嗎？」直接按確定（swal 第二個參數是確定後的 callback）
  h.alert = (...args) => {
    h.alerts.push(args)
    if (typeof args[1] === 'function') args[1]()
  }
  h.handlePageClick = () => {
    h.reloads += 1
    return Promise.resolve()
  }
  return h
}

function settle (p) {
  return p.then(v => ({ ok: true, v }), e => ({ ok: false, e }))
}

describe('admin 畫面：停用／恢復／封鎖失敗要顯示原因', function () {
  let server
  let base
  let a
  let b
  const origPost = request.post
  const origDel = request.del
  const origLocalStorage = global.localStorage

  before(function *() {
    yield models.sequelize.sync({ force: true })
    const app = koa()
    app.use(bodyParser())
    app.use(mount('/api/admin/v1', jwtAuth.initialize()))
    app.use(mount('/api/admin/v1', adminServices.v1))
    server = yield new Promise(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    base = 'http://127.0.0.1:' + server.address().port
    // 畫面程式打的是相對路徑，測試時接到這台測試伺服器
    request.post = url => origPost.call(request, base + url)
    request.del = url => origDel.call(request, base + url)
  })

  after(function () {
    request.post = origPost
    request.del = origDel
    global.localStorage = origLocalStorage
    server.close()
  })

  beforeEach(function *() {
    yield models.admins.destroy({ where: {}, force: true })
    a = yield makeAdmin('a@example.com')
    b = yield makeAdmin('b@example.com')
    const token = jwtHelper({ id: a.id, email: a.email }, true)
    global.localStorage = { getItem: () => token }
  })

  it('errorMessageOf：各種失敗回應都整理成一句話', function () {
    const httpErr = new Error('Forbidden')
    httpErr.status = 403
    httpErr.response = { status: 403, body: { errors: [ { message: '不能停用或刪除自己' } ] } }
    expect(AdminActions.errorMessageOf(httpErr)).to.equal('不能停用或刪除自己')
    expect(AdminActions.errorMessageOf([ { message: 'should be an array', field: 'blocked' } ])).to.equal('should be an array')
    expect(AdminActions.errorMessageOf({})).to.equal('操作失敗，請重新整理後再試一次')
    const bare500 = new Error('Internal Server Error')
    bare500.status = 500
    bare500.response = { status: 500, body: {} }
    expect(AdminActions.errorMessageOf(bare500)).to.equal('操作失敗，請重新整理後再試一次（HTTP 500）')
  })

  it('blockAdmins：後台回 403 時，FAILED 帶的是後台寫的原因（不是 "Forbidden"）', function *() {
    const result = yield AdminActions.blockAdmins({ blocked: [ hashids.encode(a.id) ], type: 'blocked' })(makeDispatch())
    expect(result.type).to.equal(BLOCK_ADMIN_FAILED)
    expect(result.errors).to.equal('不能停用或刪除自己')
  })

  it('停用頁：後台回 404 → 跳出原因、不重載清單；資料沒變', function *() {
    const h = makeHandler(PermissionsHandler, a)
    const r = yield settle(h.blockAdmins([ hashids.encode(99999) ]))
    expect(r.ok).to.equal(false)
    expect(h.alerts).to.deep.equal([ [ '停用失敗', '找不到這位管理者', 'error' ] ])
    expect(h.reloads).to.equal(0)
    expect(yield statusOf('b@example.com')).to.equal(0)
  })

  it('停用頁：成功 → 不跳錯誤、重載清單', function *() {
    const h = makeHandler(PermissionsHandler, a)
    const r = yield settle(h.blockAdmins([ hashids.encode(b.id) ]))
    expect(r.ok).to.equal(true)
    expect(h.alerts).to.deep.equal([])
    expect(h.reloads).to.equal(1)
    expect(yield statusOf('b@example.com')).to.equal(1)
  })

  it('停用名單頁「恢復」：失敗跳原因、不重載；成功重載', function *() {
    yield models.admins.update({ status: 1 }, { where: { id: b.id } })
    let h = makeHandler(DisabledHandler, a)
    let r = yield settle(h.blockAdmins([ hashids.encode(99999) ]))
    expect(r.ok).to.equal(false)
    expect(h.alerts).to.deep.equal([ [ '恢復失敗', '找不到這位管理者', 'error' ] ])
    expect(h.reloads).to.equal(0)

    h = makeHandler(DisabledHandler, a)
    r = yield settle(h.blockAdmins([ hashids.encode(b.id) ]))
    expect(r.ok).to.equal(true)
    expect(h.alerts).to.deep.equal([])
    expect(h.reloads).to.equal(1)
    expect(yield statusOf('b@example.com')).to.equal(0)
  })

  it('停用名單頁「封鎖」：有一筆失敗就跳原因（不說「封鎖作業完成」），部分成功的照樣重載', function *() {
    yield models.admins.update({ status: 1 }, { where: { id: b.id } })
    const h = makeHandler(DisabledHandler, a)
    const r = yield settle(h.deleteAdmins([ hashids.encode(b.id), hashids.encode(99999) ]))
    expect(r.ok).to.equal(false)
    // alerts[0] 是「您確定嗎？」確認框
    expect(h.alerts.length).to.equal(2)
    expect(h.alerts[1]).to.deep.equal([ '封鎖失敗', '1 位已封鎖，1 位失敗：找不到這位管理者', 'error' ])
    expect(h.alerts.some(x => x[1] === '封鎖作業完成')).to.equal(false)
    expect(h.reloads).to.equal(1)
    expect(yield statusOf('b@example.com')).to.equal(null)
  })

  it('停用名單頁「封鎖」：全部成功 → 「封鎖作業完成」並重載', function *() {
    yield models.admins.update({ status: 1 }, { where: { id: b.id } })
    const h = makeHandler(DisabledHandler, a)
    const r = yield settle(h.deleteAdmins([ hashids.encode(b.id) ]))
    expect(r.ok).to.equal(true)
    expect(h.alerts[1]).to.deep.equal([ '刪除', '封鎖作業完成', 'success' ])
    expect(h.reloads).to.equal(1)
  })

  it('deport：後台刪除成功的回應要有 email（畫面靠它判斷成功）', function *() {
    yield models.admins.update({ status: 1 }, { where: { id: b.id } })
    const result = yield AdminActions.deport(hashids.encode(b.id))(makeDispatch())
    expect(result.type).to.equal(DELETE_ADMIN_COMPLETED)
  })
})

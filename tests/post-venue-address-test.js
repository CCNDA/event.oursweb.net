// 發文時的活動地點欄（services/v1/posts.js，Asana 1221892712321486）
// 送了非空地址 → 地址／城市／郵遞區號／國家用發文者的；沒送或只有空白 → 照舊全用主辦單位（會員資料）的
// 跑法：make test-spec（NODE_ENV=test，用 storage/db.test.sqlite，每個測試前清空）
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import supertest from 'supertest'
import models from 'src/server/db/models'
import { Op } from 'sequelize'
import jwtAuth from 'src/server/passport/local-jwt'
import services from 'src/server/services'
import jwtHelper from 'src/server/jwt-helper'
import hashids from 'src/shared/utils/hashids-plus'
import { applyOrganiser, keepSavedOrganiser } from 'src/server/services/v1/posts'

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

const ORG = {
  cid: 4321,
  ocname: '屯門某教會',
  contact: '王小明',
  zipcode: '999077',
  country: '香港',
  city: '屯門',
  address: '屯門屯富路22號'
}

describe('發文的活動地點：送了地址就用發文者的', function () {
  let server
  let member
  let token
  let seed

  before(function *() {
    yield models.sequelize.sync({ force: true })
    server = buildApp()
  })

  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    member = yield models.users.create({ email: 'p@example.org', name: 'p', passwd: 'x', status: 0 })
    // usersInfo.uid 在舊 schema 同時是 users 與 posts 的外鍵（models/userInfo.js 的 belongsTo posts），
    // SQLite 會檢查 → 先建一則 id 跟會員 id 一樣的種子活動；下面查結果都排除它
    seed = yield models.posts.create({ uid: member.id, title: 'seed', content: 'seed' })
    expect(seed.id).to.equal(member.id)
    yield models.usersInfo.create(Object.assign({ uid: member.id }, ORG))
    token = 'JWT ' + jwtHelper({ id: member.id, email: member.email }, false)
  })

  after(function () { server.close() })

  function form (extra) {
    const now = Date.now()
    return Object.assign({
      uid: hashids.encode(member.id),
      type: '1',
      prop: '1',
      startDate: now,
      endDate: now + 3600 * 1000,
      title: '活動',
      content: '內容'
    }, extra || {})
  }

  function *create (extra) {
    return yield call(supertest(server).post('/api/v1/posts').set('Authorization', token).send(form(extra)))
  }

  function *update (id, extra) {
    return yield call(supertest(server).put('/api/v1/posts/' + hashids.encode(id)).set('Authorization', token).send(form(extra)))
  }

  function *row (id) {
    return yield models.posts.findOne({ where: { id: id }, raw: true })
  }

  function *created () {
    return yield models.posts.findAll({ where: { id: { [Op.ne]: seed.id } }, raw: true })
  }

  function *onlyRow () {
    const rows = yield* created()
    expect(rows.length).to.equal(1)
    return rows[0]
  }

  function expectOrganiserVenue (r) {
    expect(r.address).to.equal(ORG.address)
    expect(r.city).to.equal(ORG.city)
    expect(r.zipcode).to.equal(ORG.zipcode)
    expect(r.country).to.equal(ORG.country)
  }

  function expectOrganiserIdentity (r) {
    expect(String(r.cid)).to.equal(String(ORG.cid))
    expect(r.ocname).to.equal(ORG.ocname)
  }

  it('新增：送了地址 → 地址、城市、郵遞區號、國家都用發文者的（會先去頭尾空白）', function *() {
    const res = yield* create({ address: ' 長沙灣永康街9號5樓 ', city: ' 長沙灣 ', zipcode: ' 000 ', country: ' 香港 ' })
    expect(res.status).to.equal(201)
    const r = yield* onlyRow()
    expect(r.address).to.equal('長沙灣永康街9號5樓')
    expect(r.city).to.equal('長沙灣')
    expect(r.zipcode).to.equal('000')
    expect(r.country).to.equal('香港')
    expectOrganiserIdentity(r)
  })

  it('新增：只送地址 → 城市、郵遞區號是空的（不混主辦單位的），國家沒填用主辦單位的', function *() {
    const res = yield* create({ address: '長沙灣永康街9號5樓', city: '  ', zipcode: '' })
    expect(res.status).to.equal(201)
    const r = yield* onlyRow()
    expect(r.address).to.equal('長沙灣永康街9號5樓')
    expect(r.city).to.equal(null)
    expect(r.zipcode).to.equal(null)
    expect(r.country).to.equal(ORG.country)
    expectOrganiserIdentity(r)
  })

  it('新增：沒送地址 → 跟以前一樣全用主辦單位的（城市等其他欄送了也一樣）', function *() {
    const res = yield* create({ city: '長沙灣', country: '台灣' })
    expect(res.status).to.equal(201)
    const r = yield* onlyRow()
    expectOrganiserVenue(r)
    expectOrganiserIdentity(r)
  })

  it('新增：地址只有空白 → 當作沒送，用主辦單位的', function *() {
    const res = yield* create({ address: '   \t ', city: '長沙灣' })
    expect(res.status).to.equal(201)
    const r = yield* onlyRow()
    expectOrganiserVenue(r)
  })

  it('新增：送了地址又自己帶 cid → cid／ocname 仍是主辦單位的', function *() {
    const res = yield* create({ address: '長沙灣永康街9號5樓', cid: 99999 })
    expect(res.status).to.equal(201)
    const r = yield* onlyRow()
    expectOrganiserIdentity(r)
  })

  it('新增：地址超過 200 字 → 驗證錯誤，不寫入', function *() {
    const res = yield* create({ address: '長'.repeat(201) })
    expect(res.status).to.equal(200)
    expect(res.body.errors).to.be.an('array')
    expect(res.body.errors[0].field).to.equal('address')
    const rows = yield* created()
    expect(rows.length).to.equal(0)
  })

  it('新增：城市超過 50 字、郵遞區號超過 20 字、地址不是字串 → 驗證錯誤', function *() {
    let res = yield* create({ address: 'a', city: 'c'.repeat(51) })
    expect(res.body.errors[0].field).to.equal('city')
    res = yield* create({ address: 'a', zipcode: '1'.repeat(21) })
    expect(res.body.errors[0].field).to.equal('zipcode')
    res = yield* create({ address: { x: 1 } })
    expect(res.body.errors[0].field).to.equal('address')
    const rows = yield* created()
    expect(rows.length).to.equal(0)
  })

  it('新增：地址剛好 200 字可以', function *() {
    const res = yield* create({ address: '長'.repeat(200) })
    expect(res.status).to.equal(201)
    const r = yield* onlyRow()
    expect(r.address).to.equal('長'.repeat(200))
  })

  it('修改：送了地址 → 用發文者的', function *() {
    yield* create()
    const saved = yield* onlyRow()
    expectOrganiserVenue(saved)
    const res = yield* update(saved.id, { address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: '香港' })
    expect(res.status).to.equal(201)
    const r = yield* row(saved.id)
    expect(r.address).to.equal('長沙灣永康街9號5樓')
    expect(r.city).to.equal('長沙灣')
    expect(r.zipcode).to.equal('000')
    expect(r.country).to.equal('香港')
    expectOrganiserIdentity(r)
  })

  it('修改：沒送地址（前台編輯畫面不送地址）→ 保留原本發文者填的地點，不蓋回主辦單位的', function *() {
    yield* create({ address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: '香港' })
    const saved = yield* onlyRow()
    expect(saved.address).to.equal('長沙灣永康街9號5樓')
    const res = yield* update(saved.id, { title: '只改標題' })
    expect(res.status).to.equal(201)
    const r = yield* row(saved.id)
    expect(r.title).to.equal('只改標題')
    expect(r.address).to.equal('長沙灣永康街9號5樓')
    expect(r.city).to.equal('長沙灣')
    expect(r.zipcode).to.equal('000')
    expect(r.country).to.equal('香港')
    expectOrganiserIdentity(r)
  })

  it('修改：沒送地址、原本就是主辦地址 → 還是主辦地址', function *() {
    yield* create()
    const saved = yield* onlyRow()
    expectOrganiserVenue(saved)
    const res = yield* update(saved.id, { title: '只改標題' })
    expect(res.status).to.equal(201)
    expectOrganiserVenue(yield* row(saved.id))
  })

  it('修改：沒送地址但送了城市 → 地址保留原本的，城市用送的', function *() {
    yield* create({ address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: '香港' })
    const saved = yield* onlyRow()
    const res = yield* update(saved.id, { city: ' 旺角 ' })
    expect(res.status).to.equal(201)
    const r = yield* row(saved.id)
    expect(r.address).to.equal('長沙灣永康街9號5樓')
    expect(r.city).to.equal('旺角')
    expect(r.zipcode).to.equal('000')
    expect(r.country).to.equal('香港')
  })

  it('修改：只送地址 → 城市、郵遞區號變空的，不留主辦單位的（omitNull 不寫 null，所以寫空字串）', function *() {
    yield* create({})
    const saved = yield* onlyRow()
    expectOrganiserVenue(saved)
    const res = yield* update(saved.id, { address: '九龍塘某路1號' })
    expect(res.status).to.equal(201)
    const r = yield* row(saved.id)
    expect(r.address).to.equal('九龍塘某路1號')
    expect(r.city).to.equal('')
    expect(r.zipcode).to.equal('')
    expect(r.country).to.equal(ORG.country)
  })

  it('修改：送 address 空字串 → 清回主辦單位的地點', function *() {
    yield* create({ address: '長沙灣永康街9號5樓', city: '長沙灣' })
    const saved = yield* onlyRow()
    const res = yield* update(saved.id, { address: '' })
    expect(res.status).to.equal(201)
    expectOrganiserVenue(yield* row(saved.id))
  })

  it('修改：地址只有空白 → 用主辦單位的', function *() {
    yield* create()
    const saved = yield* onlyRow()
    const res = yield* update(saved.id, { address: '  ', city: '長沙灣' })
    expect(res.status).to.equal(201)
    expectOrganiserVenue(yield* row(saved.id))
  })

  // 換主辦但名錄查不到（church.oursweb.net 回 nodata 或連不上）：這兩則會真的打一次名錄查詢，用不可能存在的名稱
  it('修改：換主辦但查不到、沒送地址 → 主辦與地點都維持原本的，不存沒核實的名稱和 cid', function *() {
    yield* create({ address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: '香港' })
    const saved = yield* onlyRow()
    const res = yield* update(saved.id, { title: '換主辦', ocname: 'zz不存在機構probe9x7', cid: 999 })
    expect(res.status).to.equal(201)
    const r = yield* row(saved.id)
    expect(r.title).to.equal('換主辦')
    expectOrganiserIdentity(r)
    expect(r.address).to.equal('長沙灣永康街9號5樓')
    expect(r.city).to.equal('長沙灣')
    expect(r.zipcode).to.equal('000')
    expect(r.country).to.equal('香港')
  })

  it('修改：換主辦但查不到、有送地址 → 主辦維持原本的，地點用送的', function *() {
    yield* create({})
    const saved = yield* onlyRow()
    const res = yield* update(saved.id, { ocname: 'zz不存在機構probe9x7', address: ' 九龍塘某路1號 ', city: '九龍塘' })
    expect(res.status).to.equal(201)
    const r = yield* row(saved.id)
    expectOrganiserIdentity(r)
    expect(r.address).to.equal('九龍塘某路1號')
    expect(r.city).to.equal('九龍塘')
    expect(r.zipcode).to.equal('')
    expect(r.country).to.equal(ORG.country)
  })

  it('修改：清回主辦地址、主辦的郵遞區號是空的 → 郵遞區號變空，不留原本地點的', function *() {
    yield models.usersInfo.update({ zipcode: null }, { where: { uid: member.id }, omitNull: false })
    yield* create({ address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: '香港' })
    const saved = yield* onlyRow()
    expect(saved.zipcode).to.equal('000')
    const res = yield* update(saved.id, { address: '' })
    expect(res.status).to.equal(201)
    const r = yield* row(saved.id)
    expect(r.address).to.equal(ORG.address)
    expect(r.city).to.equal(ORG.city)
    expect(r.zipcode).to.equal('')
  })

  it('新增：主辦查不到時不存刊登端帶的 cid', function *() {
    const res = yield* create({ ocname: 'zz不存在機構probe9x7', cid: 4321 })
    expect(res.status).to.equal(201)
    const r = yield* onlyRow()
    expect(r.cid).to.equal(null)
  })

  it('修改：地址超過 200 字 → 驗證錯誤，原資料不變', function *() {
    yield* create()
    const saved = yield* onlyRow()
    const res = yield* update(saved.id, { address: 'x'.repeat(201) })
    expect(res.status).to.equal(200)
    expect(res.body[0].field).to.equal('address')
    expectOrganiserVenue(yield* row(saved.id))
  })
})

describe('applyOrganiser：cid／ocname／contact 一律用主辦單位的', function () {
  it('送了地址：地點用發文者的，主辦身分用主辦單位的', function () {
    const body = { address: ' 長沙灣永康街9號5樓 ', city: '', cid: 1, ocname: 'x', contact: 'y' }
    applyOrganiser(body, ORG)
    expect(body).to.include({ cid: ORG.cid, ocname: ORG.ocname, contact: ORG.contact })
    expect(body).to.include({ address: '長沙灣永康街9號5樓', city: null, zipcode: null, country: ORG.country })
  })

  it('沒送地址：全部用主辦單位的', function () {
    const body = { city: '長沙灣', zipcode: '000', contact: 'y' }
    applyOrganiser(body, ORG)
    expect(body).to.deep.equal(ORG)
  })

  it('修改時沒送地址、原本有地址 → 四欄用原本的；送 null 也算沒送', function () {
    const saved = { cid: ORG.cid, address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: '香港' }
    const venue = { address: saved.address, city: saved.city, zipcode: saved.zipcode, country: saved.country }
    let body = { contact: 'y' }
    applyOrganiser(body, ORG, saved)
    expect(body).to.include({ cid: ORG.cid, ocname: ORG.ocname, contact: ORG.contact })
    expect(body).to.include(venue)
    body = { address: null }
    applyOrganiser(body, ORG, saved)
    expect(body).to.include(venue)
  })

  it('修改時主辦單位換了（cid 不同）→ 地點用新主辦單位的，不留舊的', function () {
    const saved = { cid: 1111, address: '舊主辦地址', city: '舊城', zipcode: '1', country: '台灣' }
    const body = {}
    applyOrganiser(body, ORG, saved)
    expect(body).to.deep.equal(ORG)
  })

  it('修改時沒送地址、只送國家 → 國家用送的，其他用原本的', function () {
    const saved = { cid: ORG.cid, address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: '香港' }
    const body = { country: ' 台灣 ' }
    applyOrganiser(body, ORG, saved)
    expect(body).to.include({ address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: '台灣' })
  })

  it('不在名錄的主辦（雙方 cid 都是 null）、主辦名稱相同 → 保留原地點', function () {
    const org = Object.assign({}, ORG, { cid: null })
    const saved = { cid: null, ocname: ORG.ocname, address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: '香港' }
    const body = {}
    applyOrganiser(body, org, saved)
    expect(body).to.include({ address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: '香港' })
  })

  it('不在名錄的主辦（雙方 cid 都是 0）、主辦名稱不同 → 改用新主辦的地點', function () {
    const org = Object.assign({}, ORG, { cid: 0 })
    const saved = { cid: 0, ocname: '別的機構', address: '舊地址', city: '舊城', zipcode: '1', country: '台灣' }
    const body = {}
    applyOrganiser(body, org, saved)
    expect(body).to.deep.equal(org)
  })

  it('一邊在名錄一邊不在（cid 4321 對 null）→ 當作換主辦，用新主辦的地點', function () {
    const saved = { cid: null, ocname: ORG.ocname, address: '舊地址', city: '舊城', zipcode: '1', country: '台灣' }
    const body = {}
    applyOrganiser(body, ORG, saved)
    expect(body).to.deep.equal(ORG)
  })

  it('保留原地點時原本國家是空的 → 國家補主辦單位的', function () {
    const saved = { cid: ORG.cid, address: '長沙灣永康街9號5樓', city: '長沙灣', zipcode: '000', country: null }
    const body = {}
    applyOrganiser(body, ORG, saved)
    expect(body).to.include({ address: '長沙灣永康街9號5樓', country: ORG.country })
  })

  it('修改時原本地址是空的 → 用主辦單位的', function () {
    const body = {}
    applyOrganiser(body, ORG, { address: '  ', city: 'x' })
    expect(body).to.deep.equal(ORG)
  })

  it('keepSavedOrganiser：沒送地址 → 主辦身分與四欄都用原本的', function () {
    const saved = { cid: 4321, ocname: '屯門某教會', contact: '王小明', address: '甲', city: '乙', zipcode: '丙', country: '香港' }
    const body = { ocname: '別間', cid: 999, contact: 'x' }
    keepSavedOrganiser(body, saved)
    expect(body).to.deep.equal({ cid: 4321, ocname: '屯門某教會', contact: '王小明', address: '甲', city: '乙', zipcode: '丙', country: '香港' })
  })

  it('keepSavedOrganiser：送空白地址也算沒送', function () {
    const saved = { cid: null, ocname: '某團契', contact: null, address: '甲', city: null, zipcode: null, country: null }
    const body = { ocname: '別間', address: '  ' }
    keepSavedOrganiser(body, saved)
    expect(body.ocname).to.equal('某團契')
    expect(body.address).to.equal('甲')
  })

  it('查不到主辦單位（null）→ 丟錯、body 不動（呼叫端照舊吞掉）', function () {
    const body = { address: ' a ', cid: 1 }
    expect(() => applyOrganiser(body, null)).to.throw()
    expect(body).to.deep.equal({ address: ' a ', cid: 1 })
  })
})

// 小雙 12/29 PR #48 審查附註：刊登端現在可以直接送 country，免費活動配幣別時不能拿到原型上的鍵
describe('eventFacts 免費活動幣別不吃原型鍵（country 由刊登端填）', function () {
  const { eventFacts } = require('src/shared/utils/event-facts')
  const base = { content: '費用：免費', startDate: '2027-01-10T02:00:00.000Z', endDate: '2027-01-10T04:00:00.000Z' }
  it('country=toString → offerCurrency null（不是函式）', function () {
    expect(eventFacts(Object.assign({}, base, { country: 'toString' })).offerCurrency).to.equal(null)
  })
  it('country=__proto__ → offerCurrency null', function () {
    expect(eventFacts(Object.assign({}, base, { country: '__proto__' })).offerCurrency).to.equal(null)
  })
  it('country=香港 → HKD（正常國名照舊）', function () {
    expect(eventFacts(Object.assign({}, base, { country: '香港' })).offerCurrency).to.equal('HKD')
  })
})

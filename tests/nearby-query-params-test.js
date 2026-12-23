// 附近查詢參數檢查：經緯度、距離、筆數一律轉數字並檢查範圍，所有值走 bind（Asana 1221800385288026）
// 跑法：make test-spec（NODE_ENV=test，SQLite；這裡把 dialect 換成 postgres、sequelize.query 換成替身，看送出去的 SQL 與參數）
import { expect } from 'chai'
import models from 'src/server/db/models'
import db from 'src/server/db'

describe('locations：nearByParams', function () {
  const P = db.locations.nearByParams
  it('數字或數字字串 → 轉成數字；沒給筆數用 20、超過上限用上限', function () {
    expect(P(undefined, { lat: 25.04, lng: 121.51, dist: 1000 })).to.deep.equal({ lat: 25.04, lng: 121.51, dist: 1000, limit: 20 })
    expect(P('50', { lat: '25.04', lng: '121.51', dist: '10000' })).to.deep.equal({ lat: 25.04, lng: 121.51, dist: 10000, limit: 50 })
    expect(P(5000, { lat: -90, lng: 180, dist: db.locations.NEARBY_MAX_DIST }).limit).to.equal(db.locations.NEARBY_MAX_LIMIT)
  })
  it('經緯度超出範圍、不是數字、缺值 → null', function () {
    ;[
      { lat: 91, lng: 121, dist: 1000 },
      { lat: -90.1, lng: 121, dist: 1000 },
      { lat: 25, lng: 180.5, dist: 1000 },
      { lat: 25, lng: -181, dist: 1000 },
      { lat: '25abc', lng: 121, dist: 1000 },
      { lat: '', lng: 121, dist: 1000 },
      { lng: 121, dist: 1000 },
      { lat: [25], lng: 121, dist: 1000 },
      { lat: { v: 25 }, lng: 121, dist: 1000 },
      { lat: true, lng: 121, dist: 1000 },
      { lat: 'Infinity', lng: 121, dist: 1000 },
      { lat: NaN, lng: 121, dist: 1000 }
    ].forEach((pat) => expect(P(20, pat), JSON.stringify(pat)).to.equal(null))
  })
  it('距離 0、負數、超過上限、不是數字 → null', function () {
    ;[0, -1, db.locations.NEARBY_MAX_DIST + 1, '1000m', '', null, undefined].forEach((dist) => {
      expect(P(20, { lat: 25, lng: 121, dist }), String(dist)).to.equal(null)
    })
  })
  it('筆數不是正整數 → null', function () {
    ;[0, -5, 1.5, '10abc', 'all', [10]].forEach((lim) => {
      expect(P(lim, { lat: 25, lng: 121, dist: 1000 }), JSON.stringify(lim)).to.equal(null)
    })
  })
  it('pattern 不是物件 → null', function () {
    ;[null, undefined, 'x', 3].forEach((pat) => expect(P(20, pat)).to.equal(null))
  })
})

describe('locations：nearBy 送出的 SQL', function () {
  const seq = models.sequelize
  const origQuery = seq.query
  const origDialect = seq.options.dialect
  let calls

  beforeEach(function () {
    calls = []
    seq.options.dialect = 'postgres'
    seq.query = function (sql, opts) { calls.push({ sql, opts }); return Promise.resolve([{ post_id: 1, start_date: 'x' }]) }
  })
  afterEach(function () {
    seq.query = origQuery
    seq.options.dialect = origDialect
  })

  it('有效參數 → SQL 字串不含任何傳入值，值全在 bind', function *() {
    const res = yield db.locations.nearBy('7', { lat: '25.0478', lng: '121.517', dist: '3000' })
    expect(calls).to.have.length(1)
    const { sql, opts } = calls[0]
    expect(opts.bind).to.include({ lat: 25.0478, lng: 121.517, dist: 3000, limit: 7, status: 0 })
    expect(opts.bind.todayStart).to.be.a('string')
    expect(opts.replacements).to.equal(undefined)
    ;['25.0478', '121.517', '3000', opts.bind.todayStart].forEach((v) => expect(sql).to.not.contain(v))
    expect(sql).to.not.match(/\$\{/)
    ;['$lng', '$lat', '$dist', '$todayStart', '$status', '$limit'].forEach((v) => expect(sql).to.contain(v))
    expect(res).to.deep.equal([{ postId: 1, startDate: 'x' }])
  })
  it('排除已刪的活動與軟刪的 locations（原生 SQL 不套 paranoid）', function *() {
    yield db.locations.nearBy(20, { lat: 25, lng: 121, dist: 1000 })
    const where = calls[0].sql.split(/\bWHERE\b/)[1].split(/\bORDER BY\b/)[0]
    expect(where).to.match(/AND\s+posts\.deleted_at\s+IS\s+NULL/)
    expect(where).to.match(/AND\s+locations\.deleted_at\s+IS\s+NULL/)
  })
  it('不合格參數 → 不查資料庫、回空', function *() {
    expect(yield db.locations.nearBy(20, { lat: '25,0', lng: 121, dist: 1000 })).to.deep.equal({})
    expect(yield db.locations.nearBy(20, { lat: 25, lng: 121, dist: '1000)' })).to.deep.equal({})
    expect(yield db.locations.nearBy('5;', { lat: 25, lng: 121, dist: 1000 })).to.deep.equal({})
    expect(yield db.locations.nearBy(20, {})).to.deep.equal({})
    expect(calls).to.have.length(0)
  })
  it('不是 postgres → 回空、不查', function *() {
    seq.options.dialect = 'sqlite'
    expect(yield db.locations.nearBy(20, { lat: 25, lng: 121, dist: 1000 })).to.deep.equal({})
    expect(calls).to.have.length(0)
  })
})

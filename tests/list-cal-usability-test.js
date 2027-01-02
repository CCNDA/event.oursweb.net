// /w/today 列表排序與 /w/cal 月曆每日標記（12/25 UX 檢視）
// - /w/today：原本照「張貼時間」新到舊，今天的活動排到第三則；改成今天進行中的在前、接著即將開始的，已結束的不列
// - /w/cal：原本每個有活動開始的日子畫紅點（活動多的月份幾乎天天都有）；改成顯示當天開始的活動數
// 跑法：make test-spec（NODE_ENV=test，用 storage/db.test.sqlite）
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import supertest from 'supertest'
import models from 'src/server/db/models'
import jwtAuth from 'src/server/passport/local-jwt'
import services from 'src/server/services'
import Post from 'src/server/db/dao/posts/postsProvider'
import { calDayMark, CAL_COUNT_MAX } from 'src/shared/utils/cal-utils'

// 台北 2026-12-25（五）中午
const NOW = new Date('2026-12-25T04:00:00Z')
// 台北某天某時（UTC+8）
const tpe = (ymd, hm) => new Date(ymd + 'T' + (hm || '00:00') + ':00+08:00')
const titles = (rows) => rows.map((r) => r.title)

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

describe('/w/today 列表：今天進行中的在前，接著即將開始的', function () {
  let owner
  const make = (title, start, end, extra) => models.posts.create(Object.assign({
    uid: owner.id, title, content: 'x', status: 0, startDate: start, endDate: end
  }, extra || {}))

  before(function *() {
    yield models.sequelize.sync({ force: true })
    owner = yield models.users.create({ email: 'today@example.org', name: 'today', status: 0 })
    // 刻意讓建立順序（舊的 created_at 排序）跟日期順序相反
    yield make('2027/06 報名', tpe('2027-06-01'), tpe('2027-06-01'))
    yield make('2017～2037 常態公告', tpe('2017-01-01'), tpe('2037-12-31'))
    yield make('01/10', tpe('2027-01-10'), tpe('2027-01-10'))
    yield make('12/26 明天', tpe('2026-12-26', '09:00'), tpe('2026-12-26', '12:00'))
    yield make('12/04-12/19 已結束', tpe('2026-12-04'), tpe('2026-12-19'))
    yield make('昨天結束', tpe('2026-12-24'), tpe('2026-12-24'))
    yield make('進行中 12/20 起', tpe('2026-12-20'), tpe('2026-12-31'))
    yield make('今天晚上', tpe('2026-12-25', '19:00'), tpe('2026-12-25', '21:00'))
    yield make('下架的今天活動', tpe('2026-12-25'), tpe('2026-12-25'), { status: 1 })
    yield make('今年整季 10/01 起', tpe('2026-10-01'), tpe('2027-03-31'))
    yield make('12/28', tpe('2026-12-28'), tpe('2026-12-28'))
  })

  it('排序：今天開始→較早開始仍進行中→明天起依開始日→開始超過 30 天的長期刊登在最後；已結束、下架的不列', function *() {
    const rows = yield Post.list(0, 20, 'default', NOW)
    expect(titles(rows)).to.deep.equal([
      '今天晚上', '進行中 12/20 起',
      '12/26 明天', '12/28', '01/10', '2027/06 報名',
      '今年整季 10/01 起', '2017～2037 常態公告'
    ])
  })

  it('分頁穩定：逐頁取（limit=3）接起來跟一次取完一樣', function *() {
    const all = titles(yield Post.list(0, 20, 'default', NOW))
    const paged = []
    for (let offset = 0; offset < all.length; offset += 3) {
      paged.push(...titles(yield Post.list(offset, 3, 'default', NOW)))
    }
    expect(paged).to.deep.equal(all)
  })

  it('台北日期：台北 12/26 00:30（UTC 12/25 16:30）時，12/25 的活動已結束、明天的變成今天', function *() {
    const rows = yield Post.list(0, 20, 'default', new Date('2026-12-25T16:30:00Z'))
    const t = titles(rows)
    expect(t).to.not.include('今天晚上')
    expect(t[0]).to.equal('12/26 明天')
  })

  it('RSS（mode=rss）不受影響：照 id 新到舊、含已結束的', function *() {
    const rows = yield Post.list(0, 3, 'rss')
    expect(titles(rows)).to.deep.equal(['12/28', '今年整季 10/01 起', '今天晚上'])
  })

  it('GET /api/v1/posts（/w/today 用的 API）回同樣的順序', function *() {
    const app = koa()
    app.use(mount('/api/v1', jwtAuth.initialize()))
    app.use(mount('/api/v1', services.v1))
    const server = app.listen()
    // 把「現在」固定在 NOW，不然過了 2027/01/10 這項就驗不到東西
    const realList = Post.list
    let used = 0
    Post.list = (offset, limit, mode) => { used++; return realList(offset, limit, mode, NOW) }
    try {
      const res = yield call(supertest(server).get('/api/v1/posts').query({ offset: 0, limit: 20 }))
      expect(res.status).to.equal(200)
      expect(used).to.equal(1)
      expect(titles(res.body)).to.deep.equal([
        '今天晚上', '進行中 12/20 起',
        '12/26 明天', '12/28', '01/10', '2027/06 報名',
        '今年整季 10/01 起', '2017～2037 常態公告'
      ])
    } finally {
      Post.list = realList
      server.close()
    }
  })
})

describe('/w/cal 月曆：每日標記', function () {
  it('calDayMark：顯示當天開始的活動數，沒有就不標', function () {
    const cals = { count: [10, 3, 5, null, 2], countStart: [null, 2, null, null, 1] }
    expect(calDayMark(cals, 1)).to.deep.equal({ total: 3, starts: 2, label: '2' })
    // 有進行中、但沒有活動在這天開始：不標（長期刊登每天都算進 count，用它就等於天天有標記）
    expect(calDayMark(cals, 2)).to.deep.equal({ total: 5, starts: 0, label: '' })
    expect(calDayMark(cals, 3)).to.deep.equal({ total: 0, starts: 0, label: '' })
    expect(calDayMark(cals, 4).label).to.equal('1')
    // 陣列外、索引 0（當月總數）都不算
    expect(calDayMark(cals, 0).label).to.equal('')
    expect(calDayMark(cals, 31).label).to.equal('')
  })

  it('calDayMark：超過 99 顯示 99+；資料還沒載入、格式不對都當 0', function () {
    const big = []
    big[5] = 250
    expect(calDayMark({ countStart: big }, 5).label).to.equal(CAL_COUNT_MAX + '+')
    expect(calDayMark({ countStart: [0, 99] }, 1).label).to.equal('99')
    expect(calDayMark({ count: [], countStart: [] }, 5).label).to.equal('')
    expect(calDayMark(undefined, 5).label).to.equal('')
    expect(calDayMark({ countStart: [0, 'x', -3, 2.7] }, 1).label).to.equal('')
    expect(calDayMark({ countStart: [0, 'x', -3, 2.7] }, 2).label).to.equal('')
    expect(calDayMark({ countStart: [0, 'x', -3, 2.7] }, 3).label).to.equal('2')
  })

  describe('countPerDayInMonth 回的 countStart 是「當天開始的活動數」，不只是 1', function () {
    before(function *() {
      yield models.sequelize.sync({ force: true })
      const owner = yield models.users.create({ email: 'cal@example.org', name: 'cal', status: 0 })
      const make = (title, start, end) => models.posts.create({
        uid: owner.id, title, content: 'x', status: 0, startDate: start, endDate: end
      })
      yield make('12/03 A', tpe('2026-12-03', '10:00'), tpe('2026-12-03', '12:00'))
      yield make('12/03 B', tpe('2026-12-03', '14:00'), tpe('2026-12-03', '16:00'))
      yield make('12/03 C 三天', tpe('2026-12-03'), tpe('2026-12-05'))
      yield make('12/10', tpe('2026-12-10'), tpe('2026-12-10'))
      yield make('長期 2017～2037', tpe('2017-01-01'), tpe('2037-12-31'))
    })

    it('12/03 開始 3 則、12/04 0 則、12/10 1 則；長期刊登只算進行中', function *() {
      const r = yield Post.countPerDayInMonth(2026, 12)
      const at = (d) => calDayMark(r, d)
      expect(at(3)).to.deep.equal({ total: 4, starts: 3, label: '3' })
      expect(at(4)).to.deep.equal({ total: 2, starts: 0, label: '' })
      expect(at(10)).to.deep.equal({ total: 2, starts: 1, label: '1' })
      expect(at(20)).to.deep.equal({ total: 1, starts: 0, label: '' })
    })
  })
})

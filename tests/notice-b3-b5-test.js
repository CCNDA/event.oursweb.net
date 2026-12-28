// 活動訊息佈告改善第二批（小薇 12/23 工單 R-vera-1223-01）
// B3：沒定義的網址回 404＋noindex（原本 <Route path="*"> 回 200 軟 404，例 /e/、/sitemap_index.xml）
// B5：活動頁 <title>「活動名稱｜活動訊息佈告」、不再接場地名；og:title 只放活動名稱
// 整頁渲染：測試伺服器同時掛 /api/v1（真的 posts.show）＋ appView（跟 seo-404-organizer-test 同一套）
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import supertest from 'supertest'
import request from 'superagent'
import fs from 'fs'
import path from 'path'
import models from 'src/server/db/models'
import services from 'src/server/services'
import hashids from 'src/shared/utils/hashids-plus'
import LOCAL_PATH from 'src/shared/utils/localpath'
import appView, { resetSitemapCache } from 'src/server/appView'
import { pageSeo, SITE_BASE } from 'src/server/seo'

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

describe('B3：pageSeo 沒定義的路徑', function () {
  it('routeNotFound → 404、noindex、沒有 canonical', function () {
    const seo = pageSeo('/e/', {}, { routeNotFound: true })
    expect(seo.status).to.equal(404)
    expect(seo.robots).to.equal('noindex')
    expect(seo.canonical).to.equal(null)
  })
  it('沒帶 opts（舊呼叫方式）→ 照舊 200、有 canonical', function () {
    const seo = pageSeo('/w/cal', { post: { detail: {}, detailStatus: null } })
    expect(seo.status).to.equal(null)
    expect(seo.canonical).to.equal(SITE_BASE + '/w/cal')
  })
})

describe('B3／B5：整頁（真的 API＋appView）', function () {
  let server
  let base
  let owner
  const origGet = request.get
  const stats = path.join(__dirname, '../storage/webpack-stats.json')
  let madeStats = false

  before(function *() {
    if (!fs.existsSync(stats)) {
      fs.writeFileSync(stats, JSON.stringify({ script: [], style: [] }))
      madeStats = true
    }
    yield models.sequelize.sync({ force: true })
    const app = koa()
    app.use(function *(next) {
      this.getLocaleFromHeader = () => (this.get('accept-language') || '').split(',')[0] || undefined
      this.session = {}
      yield next
    })
    app.use(mount('/api/v1', services.v1))
    appView(app)
    server = yield new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    base = 'http://127.0.0.1:' + server.address().port
    request.get = function (url, ...rest) {
      let u = String(url)
      if (u.indexOf(LOCAL_PATH) === 0) u = base + u.slice(LOCAL_PATH.length)
      return origGet.call(request, u, ...rest)
    }
  })
  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    resetSitemapCache()
    owner = yield models.users.create({ email: 'owner@example.org', name: 'owner', status: 1 })
  })
  after(function () {
    request.get = origGet
    server.close()
    if (madeStats) fs.unlinkSync(stats)
  })

  function *post (attrs) {
    return yield models.posts.create(Object.assign({
      uid: owner.id,
      status: 0,
      title: '聖誕佈道會',
      content: '時間：19:30－21:00',
      startDate: new Date('2027-01-09T16:00:00Z'),
      endDate: new Date('2027-01-09T16:00:00Z'),
      place: '靈糧堂',
      ocname: '靈糧國度領袖學院藝術媒體學院',
      cid: 829244
    }, attrs))
  }
  const titleOf = (html) => /<title>([^<]*)<\/title>/.exec(html)[1]
  const ogTitleOf = (html) => /<meta property="og:title" content="([^"]*)" \/>/.exec(html)[1]

  it('B3：沒定義的路徑 → 404、noindex、沒有 canonical、頁面有導覽連結', function *() {
    const urls = ['/e/', '/no-such-path/abc', '/sitemap_index.xml', '/w/cal/extra/x']
    for (const u of urls) {
      const res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(404)
      expect(res.text, u).to.contain('<meta name="robots" content="noindex" />')
      expect(res.text, u).to.not.contain('rel="canonical"')
      expect(titleOf(res.text), u).to.equal('找不到這個頁面｜活動訊息佈告')
      expect(res.text, u).to.contain('找不到這個頁面</h1>')
      expect(res.text, u).to.contain('href="/search"')
    }
  })

  it('B3：404 頁標題跟著介面語言（簡中、英文不會看到繁中）', function *() {
    const cases = [['en', 'Page not found｜OursEvents'], ['zh-hant-cn', '找不到这个页面｜活动讯息布告'], ['zh-TW', '找不到這個頁面｜活動訊息佈告']]
    for (const [lang, want] of cases) {
      const res = yield call(supertest(server).get('/no-such-path/abc').set('Accept-Language', lang))
      expect(res.status, lang).to.equal(404)
      expect(titleOf(res.text), lang).to.equal(want)
    }
  })

  it('B3：正常頁不受影響（首頁、行事曆、今日、分類、附近、存在的活動都 200、沒有 noindex）', function *() {
    const p = yield* post({})
    // /home 12/28 起 301 到 /、/search 12/28 起 noindex（gsc-duplicate-pages-test.js），不在這裡驗
    const urls = ['/', '/w/cal', '/w/today', '/w/cprop', '/w/cprop/1', '/nearby', '/w/' + hashids.encode(p.id)]
    for (const u of urls) {
      const res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(200)
      expect(res.text, u).to.not.contain('name="robots"')
    }
  })

  it('B3：/sitemap.xml、/robots.txt、/llms.txt 不是落到 SPA，照舊 200', function *() {
    for (const u of ['/sitemap.xml', '/robots.txt', '/llms.txt']) {
      const res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(200)
    }
  })

  it('B5：活動頁 <title> 是「活動名稱｜活動訊息佈告」，不接場地名；og:title 只放活動名稱', function *() {
    const titles = ['聖誕佈道會', '  前後有空白的活動  ', '2027 新春祈禱會：為台灣禱告']
    for (const t of titles) {
      const p = yield* post({ title: t, place: '台北靈糧堂六樓' })
      const res = yield call(supertest(server).get('/w/' + hashids.encode(p.id)))
      expect(res.status, t).to.equal(200)
      expect(titleOf(res.text), t).to.equal(t.trim() + '｜活動訊息佈告')
      expect(titleOf(res.text), t).to.not.contain('台北靈糧堂六樓')
      expect(ogTitleOf(res.text), t).to.equal(t.trim())
    }
  })

  it('B5：標題有 & < " 會跳脫，不會破版', function *() {
    const p = yield* post({ title: '愛 & 盼望 <聖誕> "特會"' })
    const res = yield call(supertest(server).get('/w/' + hashids.encode(p.id)))
    expect(titleOf(res.text)).to.equal('愛 &amp; 盼望 &lt;聖誕&gt; &quot;特會&quot;｜活動訊息佈告')
    expect(ogTitleOf(res.text)).to.equal('愛 &amp; 盼望 &lt;聖誕&gt; &quot;特會&quot;')
  })

  it('B5：純空白標題不會變成「｜活動訊息佈告」（小雙備註）', function *() {
    const p = yield* post({ title: '   ' })
    const res = yield call(supertest(server).get('/w/' + hashids.encode(p.id)))
    expect(titleOf(res.text)).to.not.match(/^｜/)
    expect(titleOf(res.text)).to.equal('活動訊息佈告 OursEvents')
  })

  it('B5：找不到的活動標題也是新格式「找不到這則活動｜活動訊息佈告」', function *() {
    const res = yield call(supertest(server).get('/w/' + hashids.encode(99999)))
    expect(res.status).to.equal(404)
    expect(titleOf(res.text)).to.equal('找不到這則活動｜活動訊息佈告')
  })
})

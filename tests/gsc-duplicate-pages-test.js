// GSC「重複網頁」（小薇 12/28 R-mira-1228-05；Asana 1221851799527108）
// 1. /home 跟 / 同一頁 → 301 /（導覽列、登入後也改連 /）
// 2. 大寫路由字（/W/…、/C/…、/HOME）→ 301 小寫；活動代碼分大小寫，不能跟著改
// 3. 不存在的機構頁、超出範圍的分類頁 → 404＋noindex；登入／註冊／登出／搜尋 → noindex
// 整頁渲染：跟 notice-b3-b5-test 同一套（真的 /api/v1＋appView）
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
import { normalizedPath, pageSeo, SITE_BASE } from 'src/server/seo'

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

describe('GSC 重複網頁：normalizedPath', function () {
  it('/home、/HOME、/home/ → /', function () {
    for (const p of ['/home', '/HOME', '/Home/', '/home/']) expect(normalizedPath(p), p).to.equal('/')
  })
  it('大寫路由字改小寫，活動代碼原樣', function () {
    expect(normalizedPath('/W/86brnUpD')).to.equal('/w/86brnUpD')
    expect(normalizedPath('/W/CAL')).to.equal('/w/cal')
    expect(normalizedPath('/w/CPROP/3')).to.equal('/w/cprop/3')
    expect(normalizedPath('/C/821667')).to.equal('/c/821667')
    expect(normalizedPath('/SEARCH')).to.equal('/search')
    expect(normalizedPath('/TWB/Login')).to.equal('/twb/login')
    expect(normalizedPath('/Post/abc/EDIT')).to.equal('/post/abc/edit')
  })
  it('已經是正規網址、或不是站內路由 → null（不轉）', function () {
    for (const p of ['/', '/w/86brnUpD', '/w/D5EG9TDJ', '/w/cal', '/c/821667', '/API/v1/posts', '/sitemap.xml', '/no-such', '/E/'])
      expect(normalizedPath(p), p).to.equal(null)
  })
})

describe('GSC 重複網頁：pageSeo', function () {
  it('分類頁只有 1～10；0、11、abc → 404＋noindex', function () {
    expect(pageSeo('/w/cprop/1', {}).status).to.equal(null)
    expect(pageSeo('/w/cprop/10', {}).status).to.equal(null)
    for (const p of ['/w/cprop/0', '/w/cprop/11', '/w/cprop/abc', '/w/cprop/01x']) {
      const seo = pageSeo(p, {})
      expect(seo.status, p).to.equal(404)
      expect(seo.robots, p).to.equal('noindex')
      expect(seo.canonical, p).to.equal(null)
    }
  })
  it('機構頁：讀完、沒有任何公開活動 → 404；讀取失敗 → 不判 404', function () {
    const empty = { og: { cid: '999999999', isFetching: false, data: [], oginfo: { cid: '999999999' }, errors: {} } }
    expect(pageSeo('/c/999999999', empty).status).to.equal(404)
    const failed = { og: { cid: '5', isFetching: false, data: [], oginfo: {}, errors: { x: 1 } } }
    expect(pageSeo('/c/5', failed).status).to.equal(null)
    const other = { og: { cid: '1', isFetching: false, data: [], oginfo: { cid: '1' }, errors: {} } }
    expect(pageSeo('/c/2', other).status, '別的 cid 的結果不算').to.equal(null)
    const blankErr = { og: { cid: '6', isFetching: false, data: [], oginfo: {}, errors: '' } }
    expect(pageSeo('/c/6', blankErr).status, '錯誤訊息空字串、oginfo 沒有 cid → 不判 404').to.equal(null)
    const has = { og: { cid: '7', isFetching: false, data: [{ id: 'x' }], oginfo: { cid: '7', ocname: '某教會' }, errors: {} } }
    expect(pageSeo('/c/7', has).status).to.equal(null)
    expect(pageSeo('/c/7', has).canonical).to.equal(SITE_BASE + '/c/7')
  })
  it('分類頁前導零 /w/cprop/01、/w/cprop/007 → 404', function () {
    for (const p of ['/w/cprop/01', '/w/cprop/007', '/w/cprop/010']) expect(pageSeo(p, {}).status, p).to.equal(404)
  })
  it('/HOME/foo、/home/foo 不先轉 /home/foo（normalizedPath 回 null，交給 404）', function () {
    for (const p of ['/HOME/foo', '/Home/x/y', '/home/foo']) expect(normalizedPath(p), p).to.equal(null)
  })
  it('功能頁 noindex、沒有 canonical、仍是 200', function () {
    for (const p of ['/login', '/signup', '/logout', '/search', '/twb/login']) {
      const seo = pageSeo(p, {})
      expect(seo.robots, p).to.equal('noindex')
      expect(seo.canonical, p).to.equal(null)
      expect(seo.status, p).to.equal(null)
    }
  })
})

describe('GSC 重複網頁：整頁（真的 API＋appView）', function () {
  let server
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
    const base = 'http://127.0.0.1:' + server.address().port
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
      uid: owner.id, status: 0, title: '聖誕佈道會', content: '時間：19:30',
      startDate: new Date('2027-01-09T16:00:00Z'), endDate: new Date('2027-01-09T16:00:00Z'),
      place: '靈糧堂', ocname: '某教會', cid: 829244
    }, attrs))
  }

  it('/home、/HOME → 301 /，query 原樣帶著', function *() {
    let res = yield call(supertest(server).get('/home'))
    expect(res.status).to.equal(301)
    expect(res.headers.location).to.equal('/')
    res = yield call(supertest(server).get('/HOME?utm_source=x'))
    expect(res.status).to.equal(301)
    expect(res.headers.location).to.equal('/?utm_source=x')
  })

  it('/W/<代碼> → 301 /w/<代碼>（代碼不改大小寫），轉過去是 200、canonical 小寫', function *() {
    const p = yield* post({})
    const hid = hashids.encode(p.id)
    let res = yield call(supertest(server).get('/W/' + hid))
    expect(res.status).to.equal(301)
    expect(res.headers.location).to.equal('/w/' + hid)
    res = yield call(supertest(server).get('/w/' + hid))
    expect(res.status).to.equal(200)
    expect(res.text).to.contain('<link rel="canonical" href="' + SITE_BASE + '/w/' + hid + '"')
  })

  it('/C/<cid>、/W/CAL → 301 小寫', function *() {
    let res = yield call(supertest(server).get('/C/829244'))
    expect(res.status).to.equal(301)
    expect(res.headers.location).to.equal('/c/829244')
    res = yield call(supertest(server).get('/W/CAL'))
    expect(res.status).to.equal(301)
    expect(res.headers.location).to.equal('/w/cal')
  })

  it('有活動的機構頁 200；不存在的機構（數字、非數字）404＋noindex', function *() {
    yield* post({ cid: 829244 })
    let res = yield call(supertest(server).get('/c/829244'))
    expect(res.status).to.equal(200)
    expect(res.text).to.not.contain('name="robots"')
    for (const u of ['/c/999999999', '/c/abc']) {
      res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(404)
      expect(res.text, u).to.contain('<meta name="robots" content="noindex" />')
      expect(res.text, u).to.not.contain('rel="canonical"')
    }
  })

  it('分類頁 0、11 → 404；1、10 → 200', function *() {
    for (const [u, code] of [['/w/cprop/0', 404], ['/w/cprop/11', 404], ['/w/cprop/1', 200], ['/w/cprop/10', 200]]) {
      const res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(code)
    }
  })

  it('/login、/signup、/logout、/search → 200＋noindex、沒有 canonical', function *() {
    for (const u of ['/login', '/signup', '/logout', '/search', '/search?q=abc']) {
      const res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(200)
      expect(res.text, u).to.contain('<meta name="robots" content="noindex" />')
      expect(res.text, u).to.not.contain('rel="canonical"')
    }
  })

  it('首頁 / 照舊 200、canonical 指 /、沒有 noindex', function *() {
    const res = yield call(supertest(server).get('/'))
    expect(res.status).to.equal(200)
    expect(res.text).to.contain('<link rel="canonical" href="' + SITE_BASE + '/"')
    expect(res.text).to.not.contain('name="robots"')
  })
})

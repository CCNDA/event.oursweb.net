// 活動頁找不到 → 真的 404＋noindex（Asana 1221744679261300）；Event JSON-LD organizer 補 url（Asana 1221744679968056、1221682182834714）
// 資料形狀照 12/23 開發副本（event-aio-site）真的一則：cid 是整數 829244、ocname 是教會名；網址的活動 id 是 hid
// 整頁渲染：測試伺服器同時掛 /api/v1（真的 posts.show）＋ appView；畫面 action 打的 http://localhost:3000 改接到這台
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
import postsProvider from 'src/server/db/dao/posts/postsProvider'
import { eventJsonLd, pageSeo, SITE_BASE } from 'src/server/seo'

const REAL = require('./fixtures/aio-real-posts.json').posts
const real = (id) => REAL.filter((p) => p.id === id)[0]

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

describe('SEO：Event JSON-LD organizer.url（名錄教會頁）', function () {
  const base = () => real('0K0m4fYZ')   // 有地點、ocname 是教會名
  it('有 cid（SQLite 整數）→ organizer.url 是本站 /c/:cid', function () {
    const ld = eventJsonLd(Object.assign({}, base(), { cid: 829244 }))
    expect(ld.organizer).to.deep.equal({
      '@type': 'Organization', name: base().ocname, url: SITE_BASE + '/c/829244'
    })
  })
  it('cid 是字串（Postgres BIGINT）也一樣', function () {
    const ld = eventJsonLd(Object.assign({}, base(), { cid: '829244' }))
    expect(ld.organizer.url).to.equal(SITE_BASE + '/c/829244')
  })
  it('沒有 cid、cid 是 0 或負數（正式站有舊資料）、不是數字 → 只有 name，不出 url', function () {
    [undefined, null, 0, -1, '0', '', 'abc', '12a'].forEach((cid) => {
      const ld = eventJsonLd(Object.assign({}, base(), { cid }))
      expect(ld.organizer, String(cid)).to.deep.equal({ '@type': 'Organization', name: base().ocname })
    })
  })
  it('沒有 ocname、主辦用發布者名稱 → 不掛 cid 的網址（名稱和教會頁對不上）', function () {
    const p = Object.assign({}, base(), { ocname: '', cid: 829244, 'user.name': '王小明' })
    expect(eventJsonLd(p).organizer).to.deep.equal({ '@type': 'Organization', name: '王小明' })
  })
})

describe('SEO：pageSeo 找不到活動', function () {
  const hid = hashids.encode(999)
  it('API 404 → status 404、noindex、沒有 canonical', function () {
    const seo = pageSeo('/w/' + hid, { post: { detail: { prop: 0 }, detailStatus: 404 } })
    expect(seo.status).to.equal(404)
    expect(seo.robots).to.equal('noindex')
    expect(seo.canonical).to.equal(null)
    expect(seo.jsonLd).to.equal(null)
  })
  it('API 其他錯誤（403＝讀資料庫出錯、連不上）→ 503（一時故障不要被當成不存在）', function () {
    const seo = pageSeo('/w/' + hid, { post: { detail: { prop: 0 }, detailStatus: 403 } })
    expect(seo.status).to.equal(503)
    expect(seo.robots).to.equal(null) // 一時故障不出 noindex（小雙 12/23 審）
  })
  it('固定頁 /w/cal 不受影響（detailStatus 是 null）', function () {
    const seo = pageSeo('/w/cal', { post: { detail: {}, detailStatus: null } })
    expect(seo.status).to.equal(null)
    expect(seo.robots).to.equal(null)
    expect(seo.canonical).to.equal(SITE_BASE + '/w/cal')
  })
})

describe('SEO：活動頁整頁（真的 API＋appView）', function () {
  let server
  let base
  let owner
  let apiDown = false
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
      if (u.indexOf(LOCAL_PATH) === 0) {
        // apiDown：活動 API 連不上（port 1 沒人聽）
        u = (apiDown && /\/api\/v1\/posts\/[^/?]+$/.test(u) ? 'http://127.0.0.1:1' : base) + u.slice(LOCAL_PATH.length)
      }
      return origGet.call(request, u, ...rest)
    }
  })
  beforeEach(function *() {
    apiDown = false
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
  // 找不到活動的畫面：照通用 404 頁給三個出口（UX 稽核：原本只寫「本佈告已刪除。」、沒有下一步）
  const MISSING_TEXT = ['找不到這則佈告', '可能已刪除、已過期，或網址打錯了。']
  const EXITS = [['/', '回首頁'], ['/w/cal', '看活動月曆'], ['/search', '搜尋活動']]
  const hasExit = (html, href, label) =>
    new RegExp('<a[^>]*href="' + href + '"[^>]*>' + label + '</a>').test(html)
  const expectMissingPage = (html, u) => {
    MISSING_TEXT.forEach((t) => expect(html, u + ' ' + t).to.contain(t))
    EXITS.forEach(([href, label]) => expect(hasExit(html, href, label), u + ' ' + href).to.equal(true))
    expect(html, u).to.not.contain('本佈告已刪除')
  }
  const eventLd = (html) => {
    const re = /<script type="application\/ld\+json">([^<]*)<\/script>/g
    let m
    while ((m = re.exec(html))) {
      const o = JSON.parse(m[1])
      if (o['@type'] === 'Event') return o
    }
    return null
  }

  it('存在的活動（網址是 hid）→ 200、JSON-LD organizer.url 是 /c/:cid、可索引', function *() {
    const p = yield* post({})
    const hid = hashids.encode(p.id)
    const res = yield call(supertest(server).get('/w/' + hid))
    expect(res.status).to.equal(200)
    expect(titleOf(res.text)).to.equal('聖誕佈道會｜活動訊息佈告')
    const ld = eventLd(res.text)
    expect(ld.url).to.equal(SITE_BASE + '/w/' + hid)
    expect(ld.organizer).to.deep.equal({
      '@type': 'Organization', name: '靈糧國度領袖學院藝術媒體學院', url: SITE_BASE + '/c/829244'
    })
    expect(res.text).to.not.contain('name="robots"')
    expect(res.text).to.contain(`<link rel="canonical" href="${SITE_BASE}/w/${hid}" />`)
  })

  it('沒有名錄 cid、主辦單位就是會員資料的機構 → JSON-LD organizer.url 是會員資料的機構網址；Place 帶 address、講員出 performer（GSC 12/25）', function *() {
    const p = yield* post({ cid: null, content: '時間：19:30－21:00<br>講員：王大明牧師' })
    // usersInfo.uid 在舊 schema 同時是 users 與 posts 的外鍵（models/userInfo.js 的 belongsTo posts），
    // SQLite 會檢查，所以先建活動、而且這裡 owner.id 與 p.id 都是剛清空後的 1
    expect(p.id).to.equal(owner.id)
    yield models.usersInfo.create({ uid: owner.id, ocname: '靈糧國度領袖學院藝術媒體學院', url: 'https://church.example.org/' })
    const res = yield call(supertest(server).get('/w/' + hashids.encode(p.id)))
    expect(res.status).to.equal(200)
    const ld = eventLd(res.text)
    expect(ld.organizer).to.deep.equal({
      '@type': 'Organization', name: '靈糧國度領袖學院藝術媒體學院', url: 'https://church.example.org/'
    })
    expect(ld.location.address).to.deep.equal({ '@type': 'PostalAddress', streetAddress: '靈糧堂' })
    expect(ld.performer).to.deep.equal({ '@type': 'Person', name: '王大明牧師' })
  })

  it('不存在的 hid、不是合法 hid（/w/ZZZZZZZZ、/w/abc）→ 404、找不到標題、noindex、沒有 canonical、沒有 undefined', function *() {
    yield* post({})
    const urls = ['/w/' + hashids.encode(99999), '/w/ZZZZZZZZ', '/w/abc']
    for (const u of urls) {
      const res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(404)
      expect(titleOf(res.text), u).to.equal('找不到這則活動｜活動訊息佈告')
      expect(res.text, u).to.contain('<meta name="robots" content="noindex" />')
      expect(res.text, u).to.not.contain('rel="canonical"')
      expect(res.text, u).to.not.contain('undefined |')
      expect(eventLd(res.text), u).to.equal(null)
      expectMissingPage(res.text, u)
    }
  })

  it('下架的活動（status 1）→ 404', function *() {
    const p = yield* post({ status: 1 })
    const res = yield call(supertest(server).get('/w/' + hashids.encode(p.id)))
    expect(res.status).to.equal(404)
    // 刪除／下架的和從來沒有的講法一樣，不分開
    expect(res.text).to.contain('<meta name="robots" content="noindex" />')
    expectMissingPage(res.text, 'status 1')
  })

  it('對照組：存在的活動不出「找不到」畫面', function *() {
    const p = yield* post({})
    const res = yield call(supertest(server).get('/w/' + hashids.encode(p.id)))
    expect(res.status).to.equal(200)
    expect(res.text).to.not.contain('找不到這則佈告')
    expect(res.text).to.not.contain('可能已刪除、已過期')
    expect(res.text).to.contain('聖誕佈道會')
  })

  it('站內導覽照常（找不到活動的頁面也有外框選單）', function *() {
    const ok = yield call(supertest(server).get('/w/cal'))
    const miss = yield call(supertest(server).get('/w/ZZZZZZZZ'))
    expect(miss.status).to.equal(404)
    // 外框 HeaderComponent 的選單（附近活動、張貼活動）在一般頁和找不到頁都有
    ;['/nearby', '/post'].forEach((href) => {
      expect(ok.text, href).to.contain('href="' + href + '"')
      expect(miss.text, href).to.contain('href="' + href + '"')
    })
  })

  it('活動 API 連不上 → 503（不是 404、也不是 200 軟頁），標題不出 undefined', function *() {
    const p = yield* post({})
    apiDown = true
    const res = yield call(supertest(server).get('/w/' + hashids.encode(p.id)))
    expect(res.status).to.equal(503)
    expect(res.headers['retry-after']).to.equal('600') // 請爬蟲 10 分鐘後再來（小布 12/23）
    expect(titleOf(res.text)).to.equal('活動訊息佈告 OursEvents')
    expect(res.text).to.not.contain('name="robots"')
    // 一時故障不能說「找不到」，也不能說已刪除
    expect(res.text).to.not.contain('找不到這則佈告')
    expect(res.text).to.not.contain('本佈告已刪除')
    expect(res.text).to.contain('暫時無法讀取這則佈告')
  })

  it('404、200 不帶 Retry-After', function *() {
    const p = yield* post({})
    let res = yield call(supertest(server).get('/w/' + hashids.encode(p.id)))
    expect(res.status).to.equal(200)
    expect(res.headers['retry-after']).to.equal(undefined)
    res = yield call(supertest(server).get('/w/' + hashids.encode(99999)))
    expect(res.status).to.equal(404)
    expect(res.headers['retry-after']).to.equal(undefined)
  })

  it('固定頁 /w/cal、/w/today 照舊 200、沒有 noindex', function *() {
    for (const u of ['/w/cal', '/w/today']) {
      const res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(200)
      expect(res.text, u).to.not.contain('name="robots"')
    }
  })
})

describe('postsProvider.load：hid 解出的 id 不是正的安全整數 → 不查資料庫、回空（Asana 1221789997044168）', function () {
  const origDecode = hashids.decode
  const origFindOne = models.posts.findOne
  let queried
  beforeEach(function () {
    queried = 0
    models.posts.findOne = function () { queried++; return Promise.resolve(null) }
  })
  afterEach(function () {
    hashids.decode = origDecode
    models.posts.findOne = origFindOne
  })
  // 超過 2^53（超長 hid）、帶小數（不是 BASEID 倍數）、0、負數、NaN
  ;[Math.pow(2, 60), Number.MAX_SAFE_INTEGER + 2, 1.5, 0, -3, NaN].forEach((bad) => {
    it('id = ' + bad + ' → {}，沒有查資料庫', function *() {
      hashids.decode = () => bad
      const r = yield postsProvider.load('x')
      expect(r).to.deep.equal({})
      expect(queried).to.equal(0)
    })
  })
  it('正常 id 照查', function *() {
    hashids.decode = () => 42
    yield postsProvider.load('x')
    expect(queried).to.equal(1)
  })
})

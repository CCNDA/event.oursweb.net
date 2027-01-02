// 活動訊息佈告改善第二批 B4（小薇 12/25 驗收 1.5.8）：
// /w/today、/w/cal 原本沒有 H1，也沒有 og:description、og:image；首頁沒有 og:description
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
import { pageSeo, SITE_BASE, SITE_DESCRIPTION } from 'src/server/seo'

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

const count = (html, re) => (html.match(re) || []).length
const h1s = (html) => (html.match(/<h1[^>]*>([^<]*)<\/h1>/g) || []).map((x) => x.replace(/<[^>]+>/g, ''))
const OG_DESC = /<meta property="og:description" content="[^"]+"/g
const OG_IMAGE = /<meta property="og:image" content="[^"]+"/g
const SITE_IMAGE = SITE_BASE + '/images/oursevents@2x.png'

describe('B4：pageSeo 一般頁的 og 預設值', function () {
  it('列表、月曆、分類 → og:description＝站台說明、og:image＝站台圖', function () {
    for (const u of ['/w/today', '/w/cal', '/w/cprop', '/w/cprop/1']) {
      const seo = pageSeo(u, { post: { detail: {}, detailStatus: null } })
      expect(seo.ogDescription, u).to.equal(SITE_DESCRIPTION)
      expect(seo.ogImage, u).to.equal(SITE_IMAGE)
    }
  })
  it('首頁 og:image 交給 Helmet（不重複），但 og:description 要有', function () {
    for (const u of ['/', '/home']) {
      const seo = pageSeo(u, { post: { detail: {}, detailStatus: null } })
      expect(seo.ogDescription, u).to.equal(SITE_DESCRIPTION)
      expect(seo.ogImage, u).to.equal(null)
    }
  })
  it('/home/（尾斜線）也交給 Helmet 出 og:image', function () {
    const seo = pageSeo('/home/', { post: { detail: {}, detailStatus: null } })
    expect(seo.ogImage).to.equal(null)
    expect(seo.ogDescription).to.equal(SITE_DESCRIPTION)
  })
  it('讀不到的活動頁（404／503）不出 og 預設值', function () {
    for (const st of [404, 503]) {
      const seo = pageSeo('/w/' + hashids.encode(999999), { post: { detail: {}, detailStatus: st } })
      expect(seo.status, String(st)).to.equal(st)
      expect(seo.ogDescription, String(st)).to.equal(null)
      expect(seo.ogImage, String(st)).to.equal(null)
    }
  })
  it('活動內文去標籤後是空的 → 保留站台 og:description', function () {
    for (const content of ['', '【時間】', '<p></p>']) {
      const detail = { id: 'abc', title: 't', content }
      const seo = pageSeo('/w/abc', { post: { detail, detailStatus: 200 } })
      expect(seo.ogDescription, JSON.stringify(content)).to.equal(SITE_DESCRIPTION)
      expect(seo.ogImage).to.equal(null)
    }
    const seo = pageSeo('/w/abc', { post: { detail: { id: 'abc', title: 't', content: '聚會說明' }, detailStatus: 200 } })
    expect(seo.ogDescription).to.equal(null)
  })
  it('404 頁不出 og 預設值', function () {
    const seo = pageSeo('/e/', {}, { routeNotFound: true })
    expect(seo.ogDescription).to.equal(null)
    expect(seo.ogImage).to.equal(null)
  })
})

describe('B4：整頁（真的 API＋appView）', function () {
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

  it('/w/today、/w/cal：剛好一個 H1、文字對；og:description、og:image 各一個', function *() {
    const want = { '/w/today': '所有佈告：今日與近期的基督教活動', '/w/cal': '月曆瀏覽：依日期查詢基督教活動' }
    for (const u of Object.keys(want)) {
      const res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(200)
      expect(h1s(res.text), u).to.deep.equal([want[u]])
      expect(count(res.text, OG_DESC), u).to.equal(1)
      expect(count(res.text, OG_IMAGE), u).to.equal(1)
      expect(res.text, u).to.contain('<meta property="og:image" content="' + SITE_IMAGE + '" />')
    }
  })

  it('首頁：og:description 一個、og:image 還是只有 Helmet 那一個（不重複）', function *() {
    const res = yield call(supertest(server).get('/'))
    expect(res.status).to.equal(200)
    expect(count(res.text, OG_DESC)).to.equal(1)
    expect(count(res.text, OG_IMAGE)).to.equal(1)
  })

  it('/home/：301 到首頁（GSC 重複網頁），不另外出一頁', function *() {
    const res = yield call(supertest(server).get('/home/'))
    expect(res.status).to.equal(301)
    expect(res.headers.location).to.match(/^(https?:\/\/[^/]+)?\/$/)
  })

  it('不存在的活動頁：404，og:image 只有一個、沒有站台 og:description', function *() {
    const res = yield call(supertest(server).get('/w/' + hashids.encode(999999)))
    expect(res.status).to.equal(404)
    expect(count(res.text, OG_IMAGE)).to.equal(1)
    expect(count(res.text, OG_DESC)).to.equal(0)
  })

  it('內文是空的活動頁：og:description 剛好一個（站台說明）', function *() {
    const p = yield models.posts.create({
      uid: owner.id, status: 0, title: '只有標籤', content: '【時間】',
      startDate: new Date('2027-01-09T16:00:00Z'), endDate: new Date('2027-01-09T16:00:00Z'),
      place: '靈糧堂', cid: 829244
    })
    const res = yield call(supertest(server).get('/w/' + hashids.encode(p.id)))
    expect(res.status).to.equal(200)
    expect(count(res.text, OG_DESC)).to.equal(1)
    expect(res.text).to.contain('<meta property="og:description" content="' + SITE_DESCRIPTION + '" />')
    expect(count(res.text, OG_IMAGE)).to.equal(1)
  })

  it('活動頁：og:description 只有 Helmet 那一個，不會多出站台預設的', function *() {
    const p = yield models.posts.create({
      uid: owner.id, status: 0, title: '聖誕佈道會', content: '時間：19:30－21:00',
      startDate: new Date('2027-01-09T16:00:00Z'), endDate: new Date('2027-01-09T16:00:00Z'),
      place: '靈糧堂', cid: 829244
    })
    const res = yield call(supertest(server).get('/w/' + hashids.encode(p.id)))
    expect(res.status).to.equal(200)
    expect(count(res.text, OG_DESC)).to.equal(1)
    expect(res.text).to.not.contain('<meta property="og:description" content="' + SITE_DESCRIPTION + '" />')
    expect(res.text).to.not.contain('<meta property="og:image" content="' + SITE_IMAGE + '" />')
  })
})

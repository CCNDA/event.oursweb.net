// 搜尋引擎／AI 摘要：活動 JSON-LD、各頁 description／canonical、sitemap.xml（Asana 1221670809534644）
// 跑法：make test-spec（NODE_ENV=test，用 storage/db.test.sqlite，每個測試前清空）
import { expect } from 'chai'
import koa from 'koa'
import supertest from 'supertest'
import fs from 'fs'
import path from 'path'
import models from 'src/server/db/models'
import hashids from 'src/shared/utils/hashids-plus'
import appView, { resetSitemapCache } from 'src/server/appView'
import {
  summary, canonicalUrl, eventJsonLd, jsonLdString, sitemapXml, pageSeo,
  SITE_BASE, SITE_DESCRIPTION, STATIC_PATHS
} from 'src/server/seo'

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

// 照正式站 /api/v1/posts/:hid 實際回的樣子（12/19 實查）：id 是編過的 hid、日期 ISO、
// 只顯示日期的活動存台北午夜（16:00Z）、發布者名稱攤平成 'user.name'
const HID = hashids.encode(42)
const POST = {
  id: HID,
  title: '聖誕佈道會',
  content: '<p>歡迎&nbsp;全家&amp;朋友</p>\n\n<script>alert(1)</script>一起來 <b>聽福音</b>',
  startDate: '2026-12-23T16:00:00.000Z',
  endDate: '2026-12-24T16:00:00.000Z',
  place: '台北靈糧堂',
  address: '台北市大安區和平東路二段 24 號',
  city: '台北市',
  zipcode: '106',
  country: '台灣',
  lat: 25.0257,
  lng: 121.5434,
  file: JSON.stringify(['a/poster.jpg', 'a/flyer.pdf']),
  ocname: '某某教會',
  'user.name': '發布者',
  'user.usersInfo.ocname': null,
  url: 'https://example.org/x'
}

describe('SEO：摘要與 canonical', function () {
  it('summary：去標籤、去 script、實體還原、空白收一格', function () {
    expect(summary(POST.content)).to.equal('歡迎 全家&朋友 一起來 聽福音')
  })
  it('summary：超過上限切在字元上、加「…」；剛好不加', function () {
    const s = '一'.repeat(125)
    expect(summary(s)).to.equal('一'.repeat(120) + '…')
    expect(summary('二'.repeat(120))).to.equal('二'.repeat(120))
    expect(Array.from(summary('😀'.repeat(130))).length).to.equal(121)   // 不切半個 emoji
  })
  it('summary：不是字串回空字串', function () {
    expect(summary(undefined)).to.equal('')
  })
  it('canonicalUrl：主站網址、去查詢字串與結尾斜線', function () {
    expect(canonicalUrl('/w/cal?date=2026-12')).to.equal(SITE_BASE + '/w/cal')
    expect(canonicalUrl('/w/abc/')).to.equal(SITE_BASE + '/w/abc')
    expect(canonicalUrl('/')).to.equal(SITE_BASE + '/')
    expect(canonicalUrl(undefined)).to.equal(SITE_BASE + '/')
  })
})

describe('SEO：活動 JSON-LD', function () {
  it('Event 必要與建議欄位都有、網址是 canonical', function () {
    const ld = eventJsonLd(POST)
    expect(ld['@context']).to.equal('https://schema.org')
    expect(ld['@type']).to.equal('Event')
    expect(ld.name).to.equal('聖誕佈道會')
    expect(ld.startDate).to.equal('2026-12-24')   // 台北日期，不是 UTC 的 16:00
    expect(ld.endDate).to.equal('2026-12-25')
    expect(ld.eventStatus).to.equal('https://schema.org/EventScheduled')
    expect(ld.eventAttendanceMode).to.equal('https://schema.org/OfflineEventAttendanceMode')
    expect(ld.location).to.deep.equal({
      '@type': 'Place',
      name: '台北靈糧堂',
      address: { '@type': 'PostalAddress', streetAddress: '台北市大安區和平東路二段 24 號', addressLocality: '台北市', postalCode: '106', addressCountry: 'TW' },
      geo: { '@type': 'GeoCoordinates', latitude: 25.0257, longitude: 121.5434 }
    })
    expect(ld.image).to.deep.equal([SITE_BASE + '/uploads/a/poster.jpg'])   // pdf 不算圖
    expect(ld.organizer).to.deep.equal({ '@type': 'Organization', name: '某某教會' })
    expect(ld.description).to.equal('歡迎 全家&朋友 一起來 聽福音')
    expect(ld.url).to.equal(SITE_BASE + '/w/' + HID)
  })
  it('日期：SQLite 格式（"2026-12-24 11:00:00.000 +00:00"）也解得出；台北已過午夜算隔天', function () {
    const ld = eventJsonLd(Object.assign({}, POST, { startDate: '2026-12-24 11:00:00.000 +00:00', endDate: '2026-12-24 16:30:00.000 +00:00' }))
    expect(ld.startDate).to.equal('2026-12-24')
    expect(ld.endDate).to.equal('2026-12-25')
  })
  it('主辦單位：ocname → 發布者會員資料的 ocname → 發布者名稱（攤平欄位）', function () {
    expect(eventJsonLd(Object.assign({}, POST, { ocname: null, 'user.usersInfo.ocname': '會員教會' })).organizer.name).to.equal('會員教會')
    expect(eventJsonLd(Object.assign({}, POST, { ocname: null })).organizer.name).to.equal('發布者')
    expect(eventJsonLd(Object.assign({}, POST, { ocname: null, 'user.name': null }))).to.not.have.property('organizer')
  })
  it('圖片檔名有空白、中文、# ? → 編碼（保留子目錄斜線），# 不會被當錨點', function () {
    const ld = eventJsonLd(Object.assign({}, POST, { file: JSON.stringify(['20261219/我的 海報#1?_1734567890.jpg']) }))
    expect(ld.image).to.deep.equal([SITE_BASE + '/uploads/20261219/' + encodeURIComponent('我的 海報#1?_1734567890.jpg')])
    expect(ld.image[0]).to.not.match(/[ #?]/)
  })
  it('沒有主辦單位名稱 → 用發布者；沒有圖 → 站的預設圖', function () {
    const ld = eventJsonLd(Object.assign({}, POST, { ocname: null, file: null }))
    expect(ld.organizer.name).to.equal('發布者')
    expect(ld.image).to.deep.equal([SITE_BASE + '/images/oursevents@2x.png'])
  })
  it('沒有地點、有 http 連結 → 線上活動；都沒有 → 不出活動 JSON-LD（location 必填）', function () {
    const online = eventJsonLd(Object.assign({}, POST, { place: null, address: null }))
    expect(online.location).to.deep.equal({ '@type': 'VirtualLocation', url: 'https://example.org/x' })
    expect(online.eventAttendanceMode).to.equal('https://schema.org/OnlineEventAttendanceMode')
    expect(eventJsonLd(Object.assign({}, POST, { place: null, address: null, url: 'javascript:alert(1)' }))).to.equal(null)
    expect(eventJsonLd(Object.assign({}, POST, { place: '', address: '', url: '' }))).to.equal(null)
  })
  it('活動頁沒有地點：不出活動 JSON-LD，但麵包屑照出', function () {
    const detail = Object.assign({}, POST, { place: null, address: null, url: null })
    const seo = pageSeo('/w/' + POST.id, { post: { detail } })
    expect(seo.jsonLd).to.equal(null)
    expect(seo.breadcrumbLd).to.be.a('string')
  })
  it('只有地點名稱沒有地址 → Place 不帶空的 address；座標缺一個不放 geo', function () {
    const ld = eventJsonLd(Object.assign({}, POST, { address: null, city: null, zipcode: null, country: null, lat: null }))
    expect(ld.location).to.deep.equal({ '@type': 'Place', name: '台北靈糧堂' })
  })
  it('缺 title、缺或錯的 startDate → null（不輸出半套）', function () {
    expect(eventJsonLd(Object.assign({}, POST, { title: '' }))).to.equal(null)
    expect(eventJsonLd(Object.assign({}, POST, { startDate: 'not a date' }))).to.equal(null)
    expect(eventJsonLd(null)).to.equal(null)
  })
  it('jsonLdString：內文的 </script> 不會提早結束標籤、還原後內容一樣', function () {
    const ld = eventJsonLd(Object.assign({}, POST, { title: '</script><script>alert(1)</script>\u2028' }))
    const s = jsonLdString(ld)
    expect(s).to.not.match(/<\/script/i)
    expect(s).to.not.contain('\u2028')
    expect(JSON.parse(s).name).to.equal('</script><script>alert(1)</script>\u2028')
  })
})

describe('SEO：pageSeo（appView 用）', function () {
  const hid = HID
  it('活動頁、store 裡就是這則 → 自己的摘要、canonical、JSON-LD', function () {
    const seo = pageSeo('/w/' + hid, { post: { detail: POST } })
    expect(seo.canonical).to.equal(SITE_BASE + '/w/' + hid)
    expect(seo.description).to.equal('歡迎 全家&朋友 一起來 聽福音')
    expect(JSON.parse(seo.jsonLd).name).to.equal('聖誕佈道會')
  })
  it('store 留著別則活動（換頁時）→ 不拿別則的內容', function () {
    const seo = pageSeo('/w/' + hashids.encode(43), { post: { detail: POST } })
    expect(seo.description).to.equal(SITE_DESCRIPTION)
    expect(seo.jsonLd).to.equal(null)
  })
  it('/w/cal 這種固定頁 → 全站描述、沒有 JSON-LD（就算 store 留著別則活動）', function () {
    const seo = pageSeo('/w/cal', { post: { detail: POST } })
    expect(seo.canonical).to.equal(SITE_BASE + '/w/cal')
    expect(seo.description).to.equal(SITE_DESCRIPTION)
    expect(seo.jsonLd).to.equal(null)
  })
  it('找不到的活動（store 是空的）→ 全站預設', function () {
    const seo = pageSeo('/w/' + hashids.encode(999), { post: { detail: { prop: 0 } } })
    expect(seo.description).to.equal(SITE_DESCRIPTION)
    expect(seo.jsonLd).to.equal(null)
  })
  it('內文是空的 → description 用全站描述', function () {
    const seo = pageSeo('/w/' + hid, { post: { detail: Object.assign({}, POST, { content: '<p> </p>' }) } })
    expect(seo.description).to.equal(SITE_DESCRIPTION)
  })
})

describe('SEO：index.html 樣板', function () {
  const html = fs.readFileSync(path.join(__dirname, '../views/index.html'), 'utf8')
  it('<html lang="zh-Hant">、description 用 seo.description、有 canonical 與 JSON-LD 位置', function () {
    expect(html).to.contain('<html class="no-js" lang="zh-Hant">')
    expect(html).to.contain('<meta name="description" content="{{ seo.description }}" />')
    expect(html).to.contain('<link rel="canonical" href="{{ seo.canonical }}" />')
    expect(html).to.contain('<script type="application/ld+json">{{ seo.jsonLd | safe }}</script>')
    expect(html).to.not.contain('content="活動訊息佈告服務，提供最新')   // 固定描述不再寫死
  })
})

describe('SEO：sitemap.xml', function () {
  it('sitemapXml：固定頁＋活動頁、lastmod 只留日期、網址跳脫', function () {
    // Postgres 的 BIGINT 是字串 "7"、SQLite 的時間是 "2026-12-01 03:04:05.000 +00:00"
    const xml = sitemapXml([{ id: '7', updated_at: '2026-12-01 03:04:05.000 +00:00' }])
    STATIC_PATHS.forEach((p) => expect(xml).to.contain(`<loc>${canonicalUrl(p)}</loc>`))
    expect(xml).to.contain(`<url><loc>${SITE_BASE}/w/${hashids.encode(7)}</loc><lastmod>2026-12-01</lastmod></url>`)
    expect(xml).to.match(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/)
  })

  let server
  let owner
  before(function *() {
    yield models.sequelize.sync({ force: true })
    const app = koa()
    appView(app)
    server = app.listen()
  })
  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    resetSitemapCache()
    owner = yield models.users.create({ email: 'owner@example.org', name: 'owner', status: 1 })
  })
  after(function () { server.close() })

  function *post (status, title) {
    return yield models.posts.create({ uid: owner.id, title, content: title, status })
  }

  it('GET /sitemap.xml：200、XML、只列公開活動（status 0）', function *() {
    const pub = yield post(0, '公開')
    const hidden = yield post(1, '下架')
    // 12/22 起 /sitemap.xml 是索引、活動在分檔（AIO 1；完整測試在 tests/aio-seo-test.js）
    const res = yield call(supertest(server).get('/sitemap-events-1.xml'))
    expect(res.status).to.equal(200)
    expect(res.headers['content-type']).to.match(/^application\/xml/)
    expect(res.text).to.contain(`${SITE_BASE}/w/${hashids.encode(pub.id)}</loc>`)
    expect(res.text).to.not.contain(`/w/${hashids.encode(hidden.id)}</loc>`)
    const pages = yield call(supertest(server).get('/sitemap-pages.xml'))
    expect(pages.text).to.contain(`<loc>${SITE_BASE}/</loc>`)
  })

  it('一小時內重打用快取；清快取後才看到新活動', function *() {
    yield call(supertest(server).get('/sitemap.xml'))
    const later = yield post(0, '後來新增')
    const cached = yield call(supertest(server).get('/sitemap-events-1.xml'))
    expect(cached.text).to.not.contain(`/w/${hashids.encode(later.id)}</loc>`)
    resetSitemapCache()
    const fresh = yield call(supertest(server).get('/sitemap-events-1.xml'))
    expect(fresh.text).to.contain(`/w/${hashids.encode(later.id)}</loc>`)
  })
})

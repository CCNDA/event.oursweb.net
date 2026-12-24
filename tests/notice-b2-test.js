// B2（小薇 12/23 工單 R-vera-1223-01）：sitemap 只收還沒結束＋一年內結束的公開活動，每筆帶 lastmod
// 索引分檔（/sitemap.xml → sitemap-pages＋sitemap-events-N，每檔 ≤ SITEMAP_CHUNK）、robots.txt 指向索引：1.5.0 已上線，這裡一起驗
import { expect } from "chai"
import koa from "koa"
import supertest from "supertest"
import fs from "fs"
import path from "path"
import sax from "sax"
import models from "src/server/db/models"
import hashids from "src/shared/utils/hashids-plus"
import appView, { resetSitemapCache } from "src/server/appView"
import { SITEMAP_CHUNK } from "src/server/seo"
import { sitemapCutoff, loadPublicForSitemap } from "src/server/db/dao/posts/postsProvider"

const DAY = 24 * 3600 * 1000
function call (req) {
  return new Promise((resolve, reject) => req.end((err, res) => (res ? resolve(res) : reject(err))))
}
// XML 合法：sax 嚴格模式整份解得完、沒有 error
function wellFormed (xml) {
  const p = sax.parser(true)
  let err = null
  p.onerror = (e) => { err = e; p.resume() }
  p.write(xml).close()
  return err
}

describe("B2：sitemap 的保留期限（台北日期）", function () {
  it("台北今天 0 點往前 365 天；UTC 16 點以後算台北隔天", function () {
    expect(sitemapCutoff(new Date("2026-12-24T03:00:00Z")).toISOString()).to.equal("2025-12-23T16:00:00.000Z")
    expect(sitemapCutoff(new Date("2026-12-24T15:59:00Z")).toISOString()).to.equal("2025-12-23T16:00:00.000Z")
    expect(sitemapCutoff(new Date("2026-12-24T16:00:00Z")).toISOString()).to.equal("2025-12-24T16:00:00.000Z")
  })
})

describe("B2：sitemap 只列未過期＋一年內結束（HTTP）", function () {
  let server
  let owner
  const stats = path.join(__dirname, "../storage/webpack-stats.json")
  let madeStats = false
  before(function *() {
    if (!fs.existsSync(stats)) {
      fs.writeFileSync(stats, JSON.stringify({ script: [], style: [] }))
      madeStats = true
    }
    yield models.sequelize.sync({ force: true })
    const app = koa()
    app.use(function *(next) {
      this.getLocaleFromHeader = () => undefined
      this.session = {}
      yield next
    })
    appView(app)
    server = app.listen()
  })
  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    resetSitemapCache()
    owner = yield models.users.create({ email: "owner@example.org", name: "owner", status: 1 })
  })
  after(function () {
    server.close()
    if (madeStats) fs.unlinkSync(stats)
  })
  function *post (title, endOffsetDays, extra) {
    const end = new Date(Date.now() + endOffsetDays * DAY)
    return yield models.posts.create(Object.assign({
      uid: owner.id, content: "x", status: 0, title, startDate: new Date(end.getTime() - DAY), endDate: end
    }, extra))
  }
  const urlsOf = (xml) => (xml.match(/<url>[\s\S]*?<\/url>/g) || [])

  it("未過期、半年前、364 天前結束的有；366 天前、三年前、下架、已刪的沒有；每筆有 lastmod；XML 合法", function *() {
    const keep = [yield* post("下週", 7), yield* post("半年前", -180), yield* post("364 天前", -364)]
    const drop = [yield* post("366 天前", -366), yield* post("三年前", -1095), yield* post("下架", 7, { status: 1 })]
    const del = yield* post("已刪", 7)
    yield del.destroy()
    drop.push(del)

    const idx = yield call(supertest(server).get("/sitemap.xml"))
    expect(idx.status).to.equal(200)
    expect(wellFormed(idx.text)).to.equal(null)
    const files = (idx.text.match(/<loc>[^<]*<\/loc>/g) || []).map((l) => l.replace(/<\/?loc>/g, "").replace(/^https?:\/\/[^/]+/, ""))
    expect(files).to.deep.equal(["/sitemap-pages.xml", "/sitemap-events-1.xml"])

    const ev = yield call(supertest(server).get("/sitemap-events-1.xml"))
    expect(ev.status).to.equal(200)
    expect(wellFormed(ev.text)).to.equal(null)
    keep.forEach((p) => expect(ev.text, p.title).to.contain(`/w/${hashids.encode(p.id)}</loc>`))
    drop.forEach((p) => expect(ev.text, p.title).to.not.contain(`/w/${hashids.encode(p.id)}</loc>`))
    const urls = urlsOf(ev.text)
    expect(urls.length).to.equal(keep.length)
    urls.forEach((u) => expect(u).to.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/))

    // 被拿掉的舊活動頁本身照常 200（只是不進 sitemap）
    const old = yield call(supertest(server).get("/w/" + hashids.encode(drop[1].id)))
    expect(old.status).to.equal(200)
  })

  it("子檔筆數合計 ＝ 資料庫同條件查詢的筆數；每檔不超過 SITEMAP_CHUNK", function *() {
    for (let i = 0; i < 12; i++) yield* post("近期 " + i, i - 6)
    for (let i = 0; i < 5; i++) yield* post("很舊 " + i, -400 - i)
    const dbCount = yield models.posts.count({ where: { status: 0, endDate: { [require("sequelize").Op.gte]: sitemapCutoff() } } })
    const loaded = yield* loadPublicForSitemap()
    expect(loaded.length).to.equal(dbCount)
    const idx = yield call(supertest(server).get("/sitemap.xml"))
    const names = (idx.text.match(/sitemap-events-\d+\.xml/g) || []).filter((x, i, a) => a.indexOf(x) === i)
    let total = 0
    for (const n of names) {
      const r = yield call(supertest(server).get("/" + n))
      expect(r.status, n).to.equal(200)
      const c = urlsOf(r.text).length
      expect(c, n).to.be.at.most(SITEMAP_CHUNK)
      total += c
    }
    expect(total).to.equal(dbCount)
    expect(total).to.equal(12)
  })

  it("robots.txt 指向 sitemap 索引", function *() {
    const r = yield call(supertest(server).get("/robots.txt"))
    expect(r.status).to.equal(200)
    expect(r.text).to.match(/^Sitemap: https:\/\/event\.oursweb\.net\/sitemap\.xml$/m)
  })
})

// B4（小薇 12/23 工單 R-vera-1223-01）：首頁／列表／月曆
// - 三頁各一個 H1（首頁原本就有；列表「近期活動」、月曆「活動月曆」，畫面上不佔版面）
// - 列表、月曆補 og:image（站方預設圖）與 og:description
// - 首頁 WebSite 結構化資料加 SearchAction；/search?q=… 伺服器端就把結果搜好
// 整頁渲染：測試伺服器同時掛 /api/v1＋appView（跟 seo-404-organizer-test 同一套）
import { expect } from "chai"
import koa from "koa"
import mount from "koa-mount"
import supertest from "supertest"
import request from "superagent"
import fs from "fs"
import path from "path"
import models from "src/server/db/models"
import services from "src/server/services"
import LOCAL_PATH from "src/shared/utils/localpath"
import appView, { resetSitemapCache } from "src/server/appView"
import { siteJsonLd, SITE_BASE } from "src/server/seo"
import { searchQuery } from "src/shared/components/SearchHandler"

function call (req) {
  return new Promise((resolve, reject) => req.end((err, res) => (res ? resolve(res) : reject(err))))
}
const h1s = (html) => html.match(/<h1[\s>][\s\S]*?<\/h1>/g) || []
const h1Text = (html) => h1s(html).map((h) => h.replace(/<[^>]+>/g, ""))
const metaOf = (html, prop) => {
  const m = new RegExp(`<meta[^>]*property="${prop}"[^>]*content="([^"]*)"`).exec(html) ||
    new RegExp(`<meta[^>]*content="([^"]*)"[^>]*property="${prop}"`).exec(html)
  // Helmet 把 meta 內容寫成數字字元參照（&#x5404;…），合法 HTML、FB 解得開；比對前先還原
  return m ? m[1].replace(/&#x([0-9a-f]+);/gi, (s, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (s, d) => String.fromCodePoint(Number(d))) : null
}
const ldBlocks = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]))

describe("B4：SearchAction 與 ?q=", function () {
  it("WebSite 有 SearchAction，urlTemplate 指 /search?q={search_term_string}", function () {
    const site = siteJsonLd()["@graph"].filter((n) => n["@type"] === "WebSite")[0]
    expect(site.potentialAction).to.deep.equal({
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: SITE_BASE + "/search?q={search_term_string}" },
      "query-input": "required name=search_term_string"
    })
  })
  it("searchQuery：去空白、最多 100 字；空的、陣列、沒有 → null", function () {
    expect(searchQuery({ q: "  聖誕  " })).to.equal("聖誕")
    expect(searchQuery({ q: "x".repeat(150) }).length).to.equal(100)
    expect(searchQuery({ q: "   " })).to.equal(null)
    expect(searchQuery({ q: ["a", "b"] })).to.equal(null)
    expect(searchQuery({})).to.equal(null)
    expect(searchQuery(undefined)).to.equal(null)
  })
})

describe("B4：整頁（真的 API＋appView）", function () {
  let server
  let base
  let owner
  const origGet = request.get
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
      this.getLocaleFromHeader = () => (this.get("accept-language") || "").split(",")[0] || undefined
      this.session = {}
      yield next
    })
    app.use(mount("/api/v1", services.v1))
    appView(app)
    server = yield new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s))
    })
    base = "http://127.0.0.1:" + server.address().port
    request.get = function (url, ...rest) {
      let u = String(url)
      if (u.indexOf(LOCAL_PATH) === 0) u = base + u.slice(LOCAL_PATH.length)
      return origGet.call(request, u, ...rest)
    }
  })
  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    resetSitemapCache()
    owner = yield models.users.create({ email: "owner@example.org", name: "owner", status: 1 })
  })
  after(function () {
    request.get = origGet
    server.close()
    if (madeStats) fs.unlinkSync(stats)
  })
  function *post (attrs) {
    return yield models.posts.create(Object.assign({
      uid: owner.id, status: 0, title: "聖誕佈道會", content: "歡迎參加",
      startDate: new Date(Date.now() + 3 * 864e5), endDate: new Date(Date.now() + 3 * 864e5),
      place: "靈糧堂", ocname: "某某教會"
    }, attrs))
  }

  it("首頁、列表、月曆各只有一個 H1，文字照工單（首頁沿用原本那句）", function *() {
    yield* post({})
    const want = { "/": /^活動訊息佈告/, "/w/today": /^近期活動$/, "/w/cal": /^活動月曆$/ }
    for (const u of Object.keys(want)) {
      const res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(200)
      expect(h1s(res.text).length, u).to.equal(1)
      expect(h1Text(res.text)[0], u).to.match(want[u])
    }
  })
  it("列表、月曆有 og:image（站方預設圖）與 og:description；首頁原本的 og:image 還在", function *() {
    for (const [u, desc] of [["/w/today", "各教會近期的基督教活動、聚會與課程。"], ["/w/cal", "用月曆查看各教會的活動、聚會與課程。"]]) {
      const res = yield call(supertest(server).get(u))
      expect(metaOf(res.text, "og:image"), u).to.match(/^https:\/\/[^/]+\/images\/oursevents@2x\.png$/)
      expect(metaOf(res.text, "og:description"), u).to.equal(desc)
      expect(metaOf(res.text, "og:type"), u).to.equal("website")
    }
    const home = yield call(supertest(server).get("/"))
    expect(metaOf(home.text, "og:image")).to.match(/oursevents@2x\.png$/)
  })
  it("英文介面：列表 H1、描述跟著語言", function *() {
    const res = yield call(supertest(server).get("/w/today").set("Accept-Language", "en"))
    expect(h1Text(res.text)).to.deep.equal(["Upcoming events"])
    expect(metaOf(res.text, "og:description")).to.equal("Recent Christian events, gatherings and courses from churches.")
  })
  it("首頁 JSON-LD 有 WebSite＋SearchAction 與 Organization", function *() {
    const res = yield call(supertest(server).get("/"))
    const graph = ldBlocks(res.text).filter((b) => b["@graph"])[0]["@graph"]
    expect(graph.map((n) => n["@type"])).to.include.members(["WebSite", "Organization"])
    expect(graph.filter((n) => n["@type"] === "WebSite")[0].potentialAction["@type"]).to.equal("SearchAction")
  })
  it("/search?q=聖誕 伺服器端就有結果；沒帶 q 照舊空白", function *() {
    yield* post({ title: "聖誕佈道會" })
    yield* post({ title: "青年營" })
    const res = yield call(supertest(server).get("/search?q=" + encodeURIComponent("聖誕")))
    expect(res.status).to.equal(200)
    expect(res.text).to.contain("聖誕佈道會")
    expect(res.text).to.not.contain("青年營")
    // 標題那行有下間距，不會被下面 .ui.cards 的負邊界蓋住（小薇回讀）
    expect(res.text).to.match(/<h4 style="margin-bottom:1em;"[^>]*>/)
    const none = yield call(supertest(server).get("/search"))
    expect(none.status).to.equal(200)
    expect(none.text).to.not.contain("聖誕佈道會")
  })
  it("/search?q=… → robots noindex, follow；/search 沒帶 q、q 是空白 → 沒有 robots（小布建議）", function *() {
    yield* post({ title: "聖誕佈道會" })
    const withQ = yield call(supertest(server).get("/search?q=" + encodeURIComponent("聖誕")))
    expect(withQ.text).to.contain('<meta name="robots" content="noindex, follow" />')
    for (const u of ["/search", "/search?q=%20%20"]) {
      const res = yield call(supertest(server).get(u))
      expect(res.status, u).to.equal(200)
      expect(res.text, u).to.not.contain('name="robots"')
    }
    // 別頁不受影響
    const home = yield call(supertest(server).get("/"))
    expect(home.text).to.not.contain('name="robots"')
  })
})

// 首頁公告列表（HomeHandler → newsList → GET /api/v1/posts?type=1 → listWithType）
// 12/25 UX 檢視：首頁還列著 12/04～12/19 已結束的活動、最上面是 2027/06 的報名、日期沒有年份
// 改成：只列還沒結束的（台北日期）、開始日近的在前、已開始的長期公告排後面、跨年的日期帶年份
import { expect } from "chai"
import models from "src/server/db/models"
import { listWithType, sortUpcoming, pageWindow, HOME_LONG_RUNNING_DAYS } from "src/server/db/dao/posts/postsProvider"
import { toShortDateWithYear } from "src/shared/utils/date-utils"

const DAY = 24 * 3600 * 1000
// 台北 2026-12-25（五）中午
const NOW = new Date("2026-12-25T04:00:00Z")
// 台北某天 0 點（UTC+8）
const tpe = (ymd) => new Date(ymd + "T00:00:00+08:00")
const titles = (rows) => rows.map((r) => r.title)

describe("首頁公告：sortUpcoming（純函式）", function () {
  it("已結束的不列；結束日是今天的照列", function () {
    const rows = sortUpcoming([
      { id: 1, title: "12/04-12/19 已結束", startDate: tpe("2026-12-04"), endDate: tpe("2026-12-19") },
      { id: 2, title: "昨天結束", startDate: tpe("2026-12-24"), endDate: tpe("2026-12-24") },
      { id: 3, title: "今天結束", startDate: tpe("2026-12-20"), endDate: tpe("2026-12-25") },
      { id: 4, title: "明天", startDate: tpe("2026-12-26"), endDate: tpe("2026-12-26") }
    ], NOW)
    expect(titles(rows)).to.deep.equal(["今天結束", "明天"])
  })

  it("開始日近的在前（已開始的算今天，同鍵先結束的在前）；遠的 2027/06 報名在最後", function () {
    const rows = sortUpcoming([
      { id: 1, title: "2027/06 報名", startDate: tpe("2027-06-01"), endDate: tpe("2027-06-01") },
      { id: 2, title: "01/10", startDate: tpe("2027-01-10"), endDate: tpe("2027-01-10") },
      { id: 3, title: "12/28", startDate: tpe("2026-12-28"), endDate: tpe("2026-12-28") },
      { id: 4, title: "進行中到 12/31", startDate: tpe("2026-12-20"), endDate: tpe("2026-12-31") },
      { id: 5, title: "進行中到 12/27", startDate: tpe("2026-12-23"), endDate: tpe("2026-12-27") }
    ], NOW)
    expect(titles(rows)).to.deep.equal(["進行中到 12/27", "進行中到 12/31", "12/28", "01/10", "2027/06 報名"])
  })

  it("沒有結束日（或結束日早於開始日）就看開始日", function () {
    const rows = sortUpcoming([
      { id: 1, title: "無結束日 昨天", startDate: tpe("2026-12-24"), endDate: null },
      { id: 2, title: "無結束日 今天", startDate: tpe("2026-12-25"), endDate: null },
      { id: 3, title: "無結束日 12/30", startDate: tpe("2026-12-30") },
      { id: 4, title: "結束日填錯 早於開始", startDate: tpe("2026-12-29"), endDate: tpe("2026-01-01") }
    ], NOW)
    expect(titles(rows)).to.deep.equal(["無結束日 今天", "結束日填錯 早於開始", "無結束日 12/30"])
  })

  it(`已開始、跨度超過 ${HOME_LONG_RUNNING_DAYS} 天的長期公告排在一般活動後面；還沒開始的長期公告照開始日排`, function () {
    const rows = sortUpcoming([
      { id: 1, title: "2017～2037 常態公告", startDate: tpe("2017-01-01"), endDate: tpe("2037-12-31") },
      { id: 2, title: "2027/06 單日", startDate: tpe("2027-06-01"), endDate: tpe("2027-06-01") },
      { id: 3, title: "今年整季 到 2027/03", startDate: tpe("2026-10-01"), endDate: tpe("2027-03-31") },
      { id: 4, title: "12/27", startDate: tpe("2026-12-27"), endDate: tpe("2026-12-27") },
      { id: 5, title: "下週起報名三個月", startDate: tpe("2027-01-01"), endDate: tpe("2027-04-01") },
      { id: 6, title: "進行中 20 天", startDate: tpe("2026-12-15"), endDate: tpe("2027-01-04") }
    ], NOW)
    expect(titles(rows)).to.deep.equal([
      "進行中 20 天", "12/27", "下週起報名三個月", "2027/06 單日",
      "今年整季 到 2027/03", "2017～2037 常態公告"
    ])
  })

  it("開始當日：當天開始的長期公告當天就排在一般活動後面（大沈 12/28：1 號 12/28～2/1、2 號 12/30 單日）", function () {
    const ev = [
      { id: 1, title: "12/28～2/1 長期", startDate: tpe("2026-12-28"), endDate: tpe("2027-02-01") },
      { id: 2, title: "12/30 單日", startDate: tpe("2026-12-30"), endDate: tpe("2026-12-30") }
    ]
    // 台北 12/28 0:00 整（UTC 12/27 16:00）就已開始
    expect(titles(sortUpcoming(ev, new Date("2026-12-27T16:00:00Z")))).to.deep.equal(["12/30 單日", "12/28～2/1 長期"])
    // 台北 12/28 中午
    expect(titles(sortUpcoming(ev, new Date("2026-12-28T04:00:00Z")))).to.deep.equal(["12/30 單日", "12/28～2/1 長期"])
    // 台北 12/28 23:59
    expect(titles(sortUpcoming(ev, new Date("2026-12-28T15:59:00Z")))).to.deep.equal(["12/30 單日", "12/28～2/1 長期"])
  })

  it("未開始：長期公告開始時間還沒到就照開始日排（跨午夜：台北 12/27 23:59 還沒開始、12/28 0:00 起排後面）", function () {
    const ev = [
      { id: 1, title: "12/28～2/1 長期", startDate: tpe("2026-12-28"), endDate: tpe("2027-02-01") },
      { id: 2, title: "12/30 單日", startDate: tpe("2026-12-30"), endDate: tpe("2026-12-30") }
    ]
    expect(titles(sortUpcoming(ev, new Date("2026-12-27T04:00:00Z")))).to.deep.equal(["12/28～2/1 長期", "12/30 單日"])
    expect(titles(sortUpcoming(ev, new Date("2026-12-27T15:59:00Z")))).to.deep.equal(["12/28～2/1 長期", "12/30 單日"])
    expect(titles(sortUpcoming(ev, new Date("2026-12-27T16:00:00Z")))).to.deep.equal(["12/30 單日", "12/28～2/1 長期"])
    // 開始時間不是 0 點：台北 12/28 10:00 開始，9:59 還沒開始、10:00 起排後面
    const at10 = [
      { id: 1, title: "12/28 10:00 起長期", startDate: new Date("2026-12-28T10:00:00+08:00"), endDate: tpe("2027-02-01") },
      { id: 2, title: "12/30 單日", startDate: tpe("2026-12-30"), endDate: tpe("2026-12-30") }
    ]
    expect(titles(sortUpcoming(at10, new Date("2026-12-28T01:59:00Z")))).to.deep.equal(["12/28 10:00 起長期", "12/30 單日"])
    expect(titles(sortUpcoming(at10, new Date("2026-12-28T02:00:00Z")))).to.deep.equal(["12/30 單日", "12/28 10:00 起長期"])
  })

  it("時區邊界：台北 12/25 23:59（UTC 15:59）結束日 12/25 的還在；台北 12/26 0:00（UTC 16:00）起就不列", function () {
    const ev = [{ id: 1, title: "12/25 結束", startDate: tpe("2026-12-25"), endDate: tpe("2026-12-25") }]
    expect(titles(sortUpcoming(ev, new Date("2026-12-25T15:59:00Z")))).to.deep.equal(["12/25 結束"])
    expect(titles(sortUpcoming(ev, new Date("2026-12-25T16:00:00Z")))).to.deep.equal([])
    // UTC 還是 12/24、台北已經 12/25 0:10：12/24 結束的已經不列
    const y = [{ id: 2, title: "12/24 結束", startDate: tpe("2026-12-24"), endDate: tpe("2026-12-24") }]
    expect(titles(sortUpcoming(y, new Date("2026-12-24T16:10:00Z")))).to.deep.equal([])
  })
})

describe("首頁公告：listWithType 查資料庫", function () {
  let owner
  beforeEach(function *() {
    yield models.sequelize.sync({ force: true })
    owner = yield models.users.create({ email: "owner@example.org", name: "owner", status: 1 })
  })
  function *post (title, start, end, extra) {
    return yield models.posts.create(Object.assign({
      uid: owner.id, content: "x", status: 0, type: 1, title, startDate: start, endDate: end
    }, extra))
  }

  it("只回未結束的公告（type=1、公開），開始日近的在前，長期公告在後，offset／limit 照排序後切", function *() {
    yield* post("12/04-12/19 已結束", tpe("2026-12-04"), tpe("2026-12-19"))
    yield* post("2027/06 報名", tpe("2027-06-01"), tpe("2027-06-01"))
    yield* post("2017～2037 常態公告", tpe("2017-01-01"), tpe("2037-12-31"))
    yield* post("今天結束", tpe("2026-12-25"), tpe("2026-12-25"))
    yield* post("12/28", tpe("2026-12-28"), tpe("2026-12-28"))
    yield* post("活動類型 type=2", tpe("2026-12-26"), tpe("2026-12-26"), { type: 2 })
    yield* post("下架", tpe("2026-12-26"), tpe("2026-12-26"), { status: 1 })
    const del = yield* post("已刪", tpe("2026-12-26"), tpe("2026-12-26"))
    yield del.destroy()

    const all = yield* listWithType(1, 0, 20, NOW)
    expect(titles(all)).to.deep.equal(["今天結束", "12/28", "2027/06 報名", "2017～2037 常態公告"])
    const page2 = yield* listWithType(1, 1, 2, NOW)
    expect(titles(page2)).to.deep.equal(["12/28", "2027/06 報名"])
    // 隔天（台北 12/26）「今天結束」那則就不列了
    const next = yield* listWithType(1, 0, 20, new Date(NOW.getTime() + DAY))
    expect(titles(next)).to.deep.equal(["12/28", "2027/06 報名", "2017～2037 常態公告"])
  })

  it("offset／limit 夾限：負數、0、非數字不會切出錯的筆數（小雙 12/25 建議）", function *() {
    yield* post("12/26", tpe("2026-12-26"), tpe("2026-12-26"))
    yield* post("12/27", tpe("2026-12-27"), tpe("2026-12-27"))
    yield* post("12/28", tpe("2026-12-28"), tpe("2026-12-28"))
    expect(titles(yield* listWithType(1, 0, -1, NOW))).to.deep.equal(["12/26", "12/27", "12/28"])
    expect(yield* listWithType(1, 0, 0, NOW)).to.deep.equal([])
    expect(titles(yield* listWithType(1, -2, 2, NOW))).to.deep.equal(["12/26", "12/27"])
    expect(titles(yield* listWithType(1, 1, 1, NOW))).to.deep.equal(["12/27"])
    expect(titles(yield* listWithType(1, "x", "y", NOW))).to.deep.equal(["12/26", "12/27", "12/28"])
  })

  it("pageWindow 規則", function () {
    expect(pageWindow(0, 20)).to.deep.equal({ start: 0, count: 20 })
    expect(pageWindow(-5, -1)).to.deep.equal({ start: 0, count: 20 })
    expect(pageWindow(3, 0)).to.deep.equal({ start: 3, count: 0 })
    expect(pageWindow(undefined, undefined)).to.deep.equal({ start: 0, count: 20 })
    expect(pageWindow("2", "5")).to.deep.equal({ start: 2, count: 5 })
    expect(pageWindow(1.9, 2.7)).to.deep.equal({ start: 1, count: 2 })
  })

  it("其他 type（例如 type=2）照原本：已結束的也查得到、開始日新的在前、分頁不變", function *() {
    yield* post("2020 已結束", tpe("2020-05-01"), tpe("2020-05-02"), { type: 2 })
    yield* post("2026/06 已結束", tpe("2026-06-01"), tpe("2026-06-01"), { type: 2 })
    yield* post("2027 還沒到", tpe("2027-03-01"), tpe("2027-03-01"), { type: 2 })
    yield* post("2017～2037 長期", tpe("2017-01-01"), tpe("2037-12-31"), { type: 2 })
    yield* post("公告", tpe("2026-12-28"), tpe("2026-12-28"))
    yield* post("下架", tpe("2026-12-26"), tpe("2026-12-26"), { type: 2, status: 1 })
    const want = ["2027 還沒到", "2026/06 已結束", "2020 已結束", "2017～2037 長期"]
    expect(titles(yield* listWithType(2, 0, 20, NOW))).to.deep.equal(want)
    expect(titles(yield* listWithType("2", 1, 2, NOW))).to.deep.equal(want.slice(1, 3))
  })

  it("type 不合法照舊回空陣列", function *() {
    expect(yield* listWithType(0, 0, 8, NOW)).to.deep.equal([])
    expect(yield* listWithType("x", 0, 8, NOW)).to.deep.equal([])
  })
})

describe("首頁公告：日期顯示 toShortDateWithYear", function () {
  // 顯示用的是瀏覽器所在時區；固定成台北，不然差一天也測不出來
  const TZ = process.env.TZ
  before(function () { process.env.TZ = "Asia/Taipei" })
  after(function () { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ })
  it("今年的只顯示 MM/DD；不同年份顯示 YYYY/MM/DD", function () {
    const now = new Date(2026, 11, 25, 12)
    expect(toShortDateWithYear("2026-12-28 00:00:00 +08:00", now)).to.equal("12/28")
    expect(toShortDateWithYear("2026-12-27T16:00:00.000Z", now)).to.equal("12/28")
    expect(toShortDateWithYear("2027-06-15 12:00:00 +08:00", now)).to.equal("2027/06/15")
    expect(toShortDateWithYear("2017-03-15 12:00:00 +08:00", now)).to.equal("2017/03/15")
    expect(toShortDateWithYear(new Date(2026, 5, 1, 12).toISOString(), now)).to.equal("06/01")
    expect(toShortDateWithYear(new Date(2027, 0, 2, 12).toISOString(), now)).to.equal("2027/01/02")
  })
})

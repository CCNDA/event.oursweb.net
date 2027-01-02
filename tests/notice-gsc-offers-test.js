// Search Console 12/24「活動結構化資料」3 項非重大問題（小秘留言，Asana 1221714058031752）
// - endDate：知道才寫；只解出開始時刻、或資料沒有結束日 → 不寫（小鹿 2027-01-02）
// - offers.validFrom：報名開放日期 openDate；沒有才用活動建立日 createdAt
// - offers.availability：報名截止日期 closeDate 已過 → SoldOut、還沒到 → InStock、沒填 → 不寫（資料庫沒有名額／額滿欄位）
// 欄位形狀照正式站 /api/v1/posts/:hid 12/24 回的真資料（openDate 是台北午夜、closeDate 是台北 23:59:59）
import { expect } from "chai"
import { eventJsonLd, taipeiIso } from "../src/server/seo"

const POST = {
  id: "zJWvwTdg",
  title: "看見餐廳聖誕分享會",
  startDate: "2026-12-13T16:00:00.000Z",
  endDate: "2026-12-13T16:00:00.000Z",
  openDate: "2026-12-01T16:00:00.000Z",
  closeDate: "2026-12-12T15:59:59.000Z",
  createdAt: "2026-12-02T02:26:21.238Z",
  content: "時間：19:30－21:00<br>費用：新台幣 300 元",
  place: "看見餐廳",
  address: "台南市南區",
  city: "台南市",
  country: "台灣"
}
const BEFORE_CLOSE = new Date("2026-12-10T04:00:00.000Z")
const AFTER_CLOSE = new Date("2026-12-12T16:00:01.000Z")
const IN_STOCK = "https://schema.org/InStock"
const SOLD_OUT = "https://schema.org/SoldOut"

describe("GSC 12/24：endDate 知道才寫", function () {
  it("開始、結束時刻都有 → 照舊用結束時刻", function () {
    const ld = eventJsonLd(POST, BEFORE_CLOSE)
    expect(ld.startDate).to.equal("2026-12-14T19:30+08:00")
    expect(ld.endDate).to.equal("2026-12-14T21:00+08:00")
  })
  it("只解出開始時刻 → 不寫 endDate（不猜 23:59）", function () {
    const ld = eventJsonLd(Object.assign({}, POST, { content: "時間：晚上 7 點半<br>費用：免費" }), BEFORE_CLOSE)
    expect(ld.startDate).to.equal("2026-12-14T19:30+08:00")
    expect(ld).to.not.have.property("endDate")
  })
  it("資料沒有結束日、也沒有時刻 → 不寫 endDate", function () {
    const ld = eventJsonLd(Object.assign({}, POST, { endDate: null, content: "費用：免費" }), BEFORE_CLOSE)
    expect(ld.startDate).to.equal("2026-12-14")
    expect(ld).to.not.have.property("endDate")
  })
  it("多日活動沒有時刻 → 照舊給結束那天的日期", function () {
    const ld = eventJsonLd(Object.assign({}, POST, { endDate: "2026-12-27T16:00:00.000Z", content: "費用：免費" }), BEFORE_CLOSE)
    expect(ld.endDate).to.equal("2026-12-28")
  })
})

describe("GSC 12/24：offers.validFrom", function () {
  it("用報名開放日期（台北時間）", function () {
    const ld = eventJsonLd(POST, BEFORE_CLOSE)
    expect(ld.offers.validFrom).to.equal("2026-12-02T00:00+08:00")
  })
  it("沒有報名開放日期 → 退回活動建立日", function () {
    const ld = eventJsonLd(Object.assign({}, POST, { openDate: null }), BEFORE_CLOSE)
    expect(ld.offers.validFrom).to.equal("2026-12-02T10:26+08:00")
  })
  it("兩個都沒有 → 不出 validFrom（不出空字串）", function () {
    const ld = eventJsonLd(Object.assign({}, POST, { openDate: null, createdAt: undefined }), BEFORE_CLOSE)
    expect(ld.offers).to.not.have.property("validFrom")
  })
  it("taipeiIso：讀不出的值 → null", function () {
    expect(taipeiIso("不是日期")).to.equal(null)
    expect(taipeiIso(null)).to.equal(null)
    expect(taipeiIso("2026-12-01T16:00:00.000Z")).to.equal("2026-12-02T00:00+08:00")
  })
})

describe("GSC 12/24：offers.availability", function () {
  it("報名截止前 → InStock", function () {
    expect(eventJsonLd(POST, BEFORE_CLOSE).offers.availability).to.equal(IN_STOCK)
  })
  it("報名截止後（活動還沒開始）→ SoldOut", function () {
    expect(eventJsonLd(POST, AFTER_CLOSE).offers.availability).to.equal(SOLD_OUT)
  })
  it("截止那一秒還算 InStock", function () {
    expect(eventJsonLd(POST, new Date("2026-12-12T15:59:59.000Z")).offers.availability).to.equal(IN_STOCK)
  })
  it("沒有截止日 → 不寫 availability（不說還有名額），其他照舊", function () {
    const o = eventJsonLd(Object.assign({}, POST, { closeDate: null }), AFTER_CLOSE).offers
    expect(o).to.not.have.property("availability")
    expect(o).to.include({ price: "300", priceCurrency: "TWD" })
  })
  it("不給 now → 用現在（2025 年就截止的活動是 SoldOut）", function () {
    const old = Object.assign({}, POST, { closeDate: "2025-08-17T15:59:59.000Z" })
    expect(eventJsonLd(old).offers.availability).to.equal(SOLD_OUT)
  })
  it("免費活動也有 availability、validFrom，price 照舊是 \"0\"", function () {
    const ld = eventJsonLd(Object.assign({}, POST, { content: "時間：19:30－21:00<br>費用：免費" }), BEFORE_CLOSE)
    expect(ld.offers).to.include({ price: "0", availability: IN_STOCK, validFrom: "2026-12-02T00:00+08:00" })
  })
  it("費用讀不出來 → 照舊不出 offers（不會只為了 availability 生出沒有價錢的 Offer）", function () {
    const ld = eventJsonLd(Object.assign({}, POST, { content: "時間：19:30－21:00" }), BEFORE_CLOSE)
    expect(ld).to.not.have.property("offers")
  })
})

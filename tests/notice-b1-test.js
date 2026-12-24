// B1（小薇 12/23 工單 R-vera-1223-01）：Event JSON-LD 補強
// - organizer.name 去掉名錄的分區後綴（「台灣國際基督教會|松山區」，12/24 測試站資料真的有）
// - location.address.addressCountry 用 ISO 兩碼（台灣 → TW）
// - offers.price 寫成字串（免費 "0"）
import { expect } from "chai"
import { eventJsonLd, countryCode, organizerDisplayName } from "../src/server/seo"

const POST = {
  id: "9wGOKiEZ",
  title: "歲末聖誕傳愛",
  startDate: "2026-12-26T16:00:00.000Z",
  endDate: "2026-12-26T16:00:00.000Z",
  content: "時間：19:30－21:00<br>費用：免費",
  place: "清豐長老教會",
  address: "高雄市鳳山區",
  city: "高雄市",
  country: "台灣",
  ocname: "台灣國際基督教會|松山區",
  cid: 829244
}

describe("B1：organizer.name 去掉分區後綴", function () {
  it("半形｜全形直線後面都去掉；前後空白也去掉", function () {
    expect(organizerDisplayName("台灣國際基督教會|松山區")).to.equal("台灣國際基督教會")
    expect(organizerDisplayName("台北靈糧堂｜大安區")).to.equal("台北靈糧堂")
    expect(organizerDisplayName("某某教會 | 中正區")).to.equal("某某教會")
    expect(organizerDisplayName("  某某教會  ")).to.equal("某某教會")
  })
  it("沒有後綴照原字；直線前面是空的就不去（不會變成空名）", function () {
    expect(organizerDisplayName("某某教會")).to.equal("某某教會")
    expect(organizerDisplayName("|松山區")).to.equal("|松山區")
  })
  it("純空白 ocname → 跳過、用下一個（發布者名稱）；全都空白 → 不出 organizer（不出空的 Organization）", function () {
    const a = eventJsonLd(Object.assign({}, POST, { ocname: "   ", "user.name": "王小明" }))
    expect(a.organizer).to.deep.equal({ "@type": "Organization", name: "王小明" })   // 不是自己的 ocname → 不掛 /c/
    const b = eventJsonLd(Object.assign({}, POST, { ocname: "   ", "user.name": " " }))
    expect(b).to.not.have.property("organizer")
  })
  it("JSON-LD：name 去後綴，organizer.url 照舊掛名錄教會頁", function () {
    const ld = eventJsonLd(POST)
    expect(ld.organizer.name).to.equal("台灣國際基督教會")
    expect(ld.organizer.url).to.match(/\/c\/829244$/)
  })
})

describe("B1：addressCountry 用 ISO 兩碼", function () {
  it("台灣／臺灣／香港／馬來西亞 → TW／TW／HK／MY；已是兩碼就轉大寫；不認得的國名照原字；空的不出", function () {
    expect(countryCode("台灣")).to.equal("TW")
    expect(countryCode("臺灣")).to.equal("TW")
    expect(countryCode("香港")).to.equal("HK")
    expect(countryCode("馬來西亞")).to.equal("MY")
    expect(countryCode("tw")).to.equal("TW")
    expect(countryCode("坦尚尼亞")).to.equal("坦尚尼亞")
    expect(countryCode("  ")).to.equal(null)
    expect(countryCode(null)).to.equal(null)
  })
  it("中國大陸 → CN；原型上的名字（toString、constructor、__proto__）不會拿到函式，照原字", function () {
    expect(countryCode("中國大陸")).to.equal("CN")
    expect(countryCode("toString")).to.equal("toString")
    expect(countryCode("constructor")).to.equal("constructor")
    expect(countryCode("__proto__")).to.equal("__proto__")
    expect(eventJsonLd(Object.assign({}, POST, { country: "toString" })).location.address.addressCountry).to.equal("toString")
  })
  it("JSON-LD：location.address.addressCountry 是 TW", function () {
    expect(eventJsonLd(POST).location.address.addressCountry).to.equal("TW")
  })
  it("沒有國家欄位 → address 不出 addressCountry", function () {
    const ld = eventJsonLd(Object.assign({}, POST, { country: "" }))
    expect(ld.location.address).to.not.have.property("addressCountry")
  })
})

describe("B1：offers 與時間（工單三種情況）", function () {
  it("免費＋有時間 → startDate 帶 +08:00、price \"0\"、TWD", function () {
    const ld = eventJsonLd(POST)
    expect(ld.startDate).to.equal("2026-12-27T19:30+08:00")
    expect(ld.endDate).to.equal("2026-12-27T21:00+08:00")
    expect(ld.offers).to.include({ "@type": "Offer", price: "0", priceCurrency: "TWD" })
  })
  it("有費用 → price 是數字字串", function () {
    const ld = eventJsonLd(Object.assign({}, POST, { content: "費用：新台幣 500 元" }))
    expect(ld.offers).to.include({ price: "500", priceCurrency: "TWD" })
  })
  it("全天（沒寫時間）→ 只給日期；判斷不了費用 → 不出 offers", function () {
    const ld = eventJsonLd(Object.assign({}, POST, { content: "歡迎自由奉獻" }))
    expect(ld.startDate).to.equal("2026-12-27")
    expect(ld).to.not.have.property("offers")
  })
})

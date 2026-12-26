// Search Console：Place 少了 address（Google 活動複合式結果 location.address 必填；Asana 1221697768357836 12/24 留言）
// 正式站 /w/zJWvwTdg 12/26 實查：place「看見餐廳」＋geo，address／city／zipcode／country 全是 null → 只有 name＋geo
// 規則：不編資料，只用看得出來的
// - 經緯度落在台灣（含金馬澎）→ addressCountry "TW"
// - 地點文字看起來就是地址（有縣／市／區／鄉／鎮／路／街／號）→ 拿來當 streetAddress
// - 都看不出來 → 照舊不給 address
import { expect } from "chai"
import { eventJsonLd } from "../src/server/seo"

const BASE = {
  id: "zJWvwTdg",
  title: "2026 歸心慢抄聖經體驗課（台南）",
  startDate: "2026-12-13T16:00:00.000Z",
  endDate: "2026-12-27T16:00:00.000Z",
  content: "",
  place: "看見餐廳",
  address: null,
  city: null,
  zipcode: null,
  country: null,
  lat: 22.9845211,
  lng: 120.216617
}
const NOW = new Date("2026-12-10T04:00:00.000Z")
const ld = (o) => eventJsonLd(Object.assign({}, BASE, o), NOW)

describe("GSC：location.address 盡量補上（不編資料）", function () {
  it("台灣經緯度、沒有結構化地址 → address 只有 addressCountry TW", function () {
    expect(ld({}).location.address).to.deep.equal({ "@type": "PostalAddress", addressCountry: "TW" })
  })
  it("金門的經緯度也算台灣", function () {
    expect(ld({ lat: 24.4321, lng: 118.3171 }).location.address.addressCountry).to.equal("TW")
  })
  it("地點文字像地址 → streetAddress 用它", function () {
    const a = ld({ place: "台北市中正區羅斯福路一段 1 號" }).location.address
    expect(a.streetAddress).to.equal("台北市中正區羅斯福路一段 1 號")
    expect(a.addressCountry).to.equal("TW")
  })
  it("地點只是場地名稱 → 不拿來當 streetAddress", function () {
    expect(ld({}).location.address).to.not.have.property("streetAddress")
    expect(ld({ place: "社區活動中心" }).location.address).to.not.have.property("streetAddress")
    expect(ld({ place: "誠品門市" }).location.address).to.not.have.property("streetAddress")
  })
  it("只有路名門牌、沒寫縣市 → 也算地址", function () {
    expect(ld({ place: "中山北路二段 77 號" }).location.address.streetAddress).to.equal("中山北路二段 77 號")
  })
  it("國外經緯度、沒有國家 → 不猜國家；地點也不像地址 → 照舊沒有 address", function () {
    expect(ld({ lat: 35.6812, lng: 139.7671, place: "Tokyo Church" }).location).to.not.have.property("address")
  })
  it("沒有經緯度、地點不像地址 → 沒有 address", function () {
    expect(ld({ lat: null, lng: null }).location).to.not.have.property("address")
  })
  it("有結構化地址 → 照舊用資料庫的欄位，不被地點文字蓋掉", function () {
    const a = ld({ place: "台北市某某路 3 號", address: "台南市南區", city: "台南市", country: "台灣" }).location.address
    expect(a).to.deep.equal({ "@type": "PostalAddress", streetAddress: "台南市南區", addressLocality: "台南市", addressCountry: "TW" })
  })
  it("資料庫有國家（非台灣）→ 用資料庫的，不被經緯度改成 TW", function () {
    expect(ld({ country: "日本" }).location.address.addressCountry).to.equal("JP")
  })
})

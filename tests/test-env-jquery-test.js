/* 測試站（NODE_ENV=test）也要載 jQuery（票 1221811369973129）
 * 前端 bundle 一律用 production 設定建置（Makefile：webpack --production），
 * production.config.js 把 jquery 設成 externals → 全域 jQuery 要由樣板的 <script> 提供。
 * 測試站跑同一份 bundle 卻沒載 → 「jQuery is not defined」、地圖沒初始化。 */
import path from "path"
import { expect } from "chai"

const nunjucks = require("nunjucks")
const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, "../views")), { autoescape: true })
const JQ = "//code.jquery.com/jquery-2.1.4.min.js"
const ctxFor = (NODE_ENV) => ({ env: { NODE_ENV }, assets: { hash: "abc123", style: ["/assets/app.css"], script: ["/assets/app.js"] } })

describe("測試站載 jQuery（1221811369973129）", () => {
  for (const name of ["index.html", "admin.html"]) {
    for (const NODE_ENV of ["production", "test"]) {
      it(name + "：NODE_ENV=" + NODE_ENV + " 有 jQuery，而且在 app.js 之前", () => {
        const html = env.render(name, ctxFor(NODE_ENV))
        expect(html).to.contain(JQ)
        expect(html.indexOf(JQ)).to.be.below(html.indexOf("/assets/app.js?v=abc123"))
      })
    }
    it(name + "：NODE_ENV=development 不載 CDN jQuery（開發版 bundle 自己帶）", () => {
      expect(env.render(name, ctxFor("development"))).to.not.contain(JQ)
    })
  }
  it("index.html：過時瀏覽器提示仍只在正式站", () => {
    expect(env.render("index.html", ctxFor("test"))).to.not.contain("outdatedbrowser.min.js")
    expect(env.render("index.html", ctxFor("production"))).to.contain("outdatedbrowser.min.js")
  })
})

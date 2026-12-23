// 台灣聖經網帳號登入：不關 TLS 驗證、帳密走 POST 內容（twbAuth.js，2026-12-24）
// 不連外：把 superagent 的 get／post 換成假的，只看送出去的方式
import { expect } from 'chai'
import request from 'superagent'
import { twbAuth } from 'src/server/twbAuth'

describe('台灣聖經網登入請求', function () {
  let orig
  let seen
  beforeEach(function () {
    orig = { get: request.get, post: request.post, tls: process.env.NODE_TLS_REJECT_UNAUTHORIZED }
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
    seen = { method: null, url: null, query: [], body: null, type: null }
    function fake (method) {
      return function (url) {
        seen.method = method
        seen.url = url
        const chain = {
          set () { return chain },
          type (t) { seen.type = t; return chain },
          query (q) { seen.query.push(q); return chain },
          send (b) { seen.body = b; return chain },
          end (cb) { cb(null, { body: { status: -1 } }) }
        }
        return chain
      }
    }
    request.get = fake('GET')
    request.post = fake('POST')
  })
  afterEach(function () {
    request.get = orig.get
    request.post = orig.post
    if (orig.tls === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = orig.tls
  })

  it('不會把 NODE_TLS_REJECT_UNAUTHORIZED 設成 0', function *() {
    try { yield twbAuth({ email: 'a@example.org', password: 'pw-123' }) } catch (e) {}
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).to.equal(undefined)
  })

  it('用 POST 表單送到 apex，密碼不在網址查詢字串', function *() {
    try { yield twbAuth({ email: 'a@example.org', password: 'pw-123' }) } catch (e) {}
    expect(seen.method).to.equal('POST')
    expect(seen.url).to.equal('https://taiwanbible.com/web/api/login.jsp')
    expect(seen.type).to.equal('form')
    expect(seen.body.password).to.equal('pw-123')
    expect(JSON.stringify(seen.query)).to.not.contain('pw-123')
    expect(seen.url).to.not.contain('pw-123')
  })
})

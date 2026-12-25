// SSR 狀態 window.STATE_FROM_SERVER：會員輸入的活動標題／內文不可跳出 <script>（stored XSS，2026-12-25）
// 跑法：make test-spec（NODE_ENV=test）
import { expect } from 'chai'
import vm from 'vm'
import { serverStateScript } from 'src/server/appView'

const EVIL_TITLE = '</script><script>alert(1)</script>\u2028x\u2029y'
const EVIL_CONTENT = '<p>a & b</p></SCRIPT><img src=x onerror=alert(1)>'
const STATE = {
  post: {
    detail: { title: EVIL_TITLE, content: EVIL_CONTENT, place: '台北 <b>x' },
  },
}

const PREFIX = 'window.STATE_FROM_SERVER='

// 取出 <script> 內的 JS 本體
function innerJs (html) {
  const m = html.match(/^<script[^>]*>([\s\S]*)<\/script>$/)
  expect(m, 'serverStateScript 應輸出單一 <script> 元素').to.not.equal(null)
  return m[1]
}

describe('SSR 狀態 STATE_FROM_SERVER 跳脫', function () {
  it('標題含 </script><script>…：整段只有最後一個 </script>，內容沒有 < > & 與 U+2028/2029', function () {
    const html = serverStateScript(STATE)
    expect(html.match(/<\/script/ig)).to.have.length(1)
    const js = innerJs(html)
    expect(js).to.not.match(/<\/script/i)
    expect(js).to.not.contain('<')
    expect(js).to.not.contain('>')
    expect(js).to.not.contain('&')
    expect(js).to.not.contain('\u2028')
    expect(js).to.not.contain('\u2029')
  })

  it('JSON.parse 還原後跟原本的 state 一樣', function () {
    const js = innerJs(serverStateScript(STATE))
    expect(js.indexOf(PREFIX)).to.equal(0)
    expect(js.slice(-1)).to.equal(';')
    const parsed = JSON.parse(js.slice(PREFIX.length, -1))
    expect(parsed).to.deep.equal(STATE)
    expect(parsed.post.detail.title).to.equal(EVIL_TITLE)
  })

  it('當成 JS 執行（瀏覽器實際做的事）也還原成原本的 state', function () {
    const js = innerJs(serverStateScript(STATE))
    const sandbox = { window: {} }
    vm.runInNewContext(js, sandbox)
    expect(sandbox.window.STATE_FROM_SERVER).to.deep.equal(STATE)
  })
})

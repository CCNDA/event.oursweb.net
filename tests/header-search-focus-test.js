// 手機頂欄搜尋框：焦點離開整個表單才收起（2027-01-01，PR #36 第二審抓到）
// 原本只看輸入框失焦：鍵盤 Tab 到放大鏡按鈕，300 毫秒後整塊被收掉，按鈕按不到
// 跑法：make test-spec。真的瀏覽器操作另外在測試站用 Playwright 驗
import { expect } from 'chai'
import { jsdom } from 'jsdom'
import Header from 'src/shared/components/HeaderComponent'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

describe('手機頂欄搜尋框的收合', function () {
  let origDocument
  let doc
  let header
  let form

  beforeEach(function () {
    origDocument = global.document
    doc = jsdom('<form><input id="q"><button id="go">go</button></form><a id="out" href="/">x</a>')
    global.document = doc
    form = doc.querySelector('form')
    header = new Header({ auth: {}, search: {}, _T: (key) => key })
    header.state = Object.assign({}, header.state, { hideSearchBox: false })
    header.setState = (next) => { header.state = Object.assign({}, header.state, next) }
  })
  afterEach(function () {
    header.componentWillUnmount()
    if (origDocument === undefined) delete global.document
    else global.document = origDocument
  })

  it('焦點從輸入框移到放大鏡按鈕：不收', function *() {
    doc.getElementById('go').focus()
    header.handleFormBlur({ currentTarget: form })
    yield wait(400)
    expect(doc.activeElement.id).to.equal('go')
    expect(header.state.hideSearchBox).to.equal(false)
  })

  it('焦點離開整個表單：收起', function *() {
    doc.getElementById('out').focus()
    header.handleFormBlur({ currentTarget: form })
    yield wait(400)
    expect(header.state.hideSearchBox).to.equal(true)
  })

  it('離開後 300 毫秒內又回到表單：不收', function *() {
    doc.getElementById('out').focus()
    header.handleFormBlur({ currentTarget: form })
    header.handleFormFocus()
    yield wait(400)
    expect(header.state.hideSearchBox).to.equal(false)
  })

  it('收合綁在整個表單上，不是只綁輸入框', function () {
    const find = (el, type) => {
      if (!el || typeof el !== 'object') return []
      if (Array.isArray(el)) return el.reduce((a, c) => a.concat(find(c, type)), [])
      const kids = el.props ? find(el.props.children, type) : []
      return el.type === type ? [el].concat(kids) : kids
    }
    const forms = find(header.render(), 'form')
    expect(forms).to.have.length(2)
    forms.forEach((f) => {
      expect(f.props.onBlur).to.equal(header.handleFormBlur)
      expect(f.props.onFocus).to.equal(header.handleFormFocus)
      expect(find(f, 'input')[0].props.onBlur).to.equal(undefined)
    })
  })
})

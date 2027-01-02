// 同一頁換 ?q= 要重搜（Asana 1221812958924356；小雙 12/24 審 PR #29 的不擋備註）
// - /search?q=A → /search?q=B（前進／後退、站內 pushState）元件不會重掛，只會收到新的 location
// - 新 q 跟舊 q 不同 → 用新 q 重搜（reload）；q 沒變、q 變空白 → 不搜
// - 搜尋結果區有 role=status 的即時區，讀屏軟體會念出新的搜尋標題／找不到
// 跑法：make test-spec
import { expect } from 'chai'
import React from 'react'
import ReactDOMServer from 'react-dom/server'
import * as SearchActions from 'src/shared/actions/SearchActions'
import { SearchHandler } from 'src/shared/components/SearchHandler'
import Search from 'src/shared/components/SearchComponent'
import counterpart from 'counterpart'

counterpart.registerTranslations('zh-hant-tw', require('src/shared/i18n/zh-hant-tw'))
counterpart.setLocale('zh-hant-tw')

function makeHandler (q, search) {
  const calls = []
  const dispatch = (action) => { calls.push(action); return action }
  const props = {
    dispatch,
    location: { query: q === undefined ? {} : { q } },
    search: search || { pattern: q || '', data: [], isFetching: false },
    _T: (k) => k
  }
  const h = new SearchHandler(props)
  h.props = props
  h.context = { store: {} }
  return { h, calls, props }
}

describe('搜尋頁：同一頁換 ?q= 會重搜', function () {
  let orig
  let searched

  beforeEach(function () {
    searched = []
    orig = SearchActions.searchPost
    // 換成記錄參數的假動作，不真的打 API
    require('src/shared/actions/SearchActions').searchPost = (...args) => {
      searched.push(args)
      return { type: 'FAKE_SEARCH', args }
    }
  })

  afterEach(function () {
    require('src/shared/actions/SearchActions').searchPost = orig
  })

  it('q=A 換成 q=B：用 B 重搜，從第 0 筆、reload', function () {
    const { h, props } = makeHandler('甲')
    h.componentWillReceiveProps({ ...props, location: { query: { q: '乙' } } })
    expect(searched).to.deep.equal([['乙', 0, 20, true]])
  })

  it('q 沒變（例：捲動載入後 props 更新）：不重搜', function () {
    const { h, props } = makeHandler('甲')
    h.componentWillReceiveProps({ ...props, location: { query: { q: '甲' } } })
    expect(searched).to.have.length(0)
  })

  it('q 前後空白不同但整理後相同：不重搜', function () {
    const { h, props } = makeHandler('甲')
    h.componentWillReceiveProps({ ...props, location: { query: { q: '  甲 ' } } })
    expect(searched).to.have.length(0)
  })

  it('q 變空白或拿掉：不搜', function () {
    const { h, props } = makeHandler('甲')
    h.componentWillReceiveProps({ ...props, location: { query: { q: '   ' } } })
    h.componentWillReceiveProps({ ...props, location: { query: {} } })
    expect(searched).to.have.length(0)
  })

  it('B 再回到 A（上一頁）：store 裡是 B 的結果，要用 A 重搜', function () {
    const { h, props } = makeHandler('乙', { pattern: '乙', data: [], isFetching: false })
    h.componentWillReceiveProps({ ...props, location: { query: { q: '甲' } } })
    expect(searched).to.deep.equal([['甲', 0, 20, true]])
  })
})

describe('搜尋頁：結果狀態即時區（aria-live）', function () {
  const base = { loadFunc: () => {}, defaultLocale: 'zh-hant-tw', _T: (k) => k }

  it('有 q：標題放在 role=status aria-live=polite 的區塊裡', function () {
    const html = ReactDOMServer.renderToStaticMarkup(
      <Search {...base} query="甲" search={{ pattern: '甲', data: [], isFetching: true }} />)
    expect(html).to.match(/<div[^>]*role="status"[^>]*aria-live="polite"[^>]*>[\s\S]*「甲」的搜尋結果/)
  })

  it('找不到：即時區裡也念「找不到符合的活動」', function () {
    const html = ReactDOMServer.renderToStaticMarkup(
      <Search {...base} query="甲" search={{ pattern: '甲', data: [], isFetching: false }} />)
    const live = html.match(/<div[^>]*role="status"[^>]*>([\s\S]*?)<\/div>/)
    expect(live, '找不到 role=status 區塊').to.not.equal(null)
    expect(live[1]).to.contain('找不到符合的活動')
  })

  it('沒有 q：即時區存在但是空的（先放好，之後換內容才念得到）', function () {
    const html = ReactDOMServer.renderToStaticMarkup(
      <Search {...base} query="" search={{ pattern: '', data: [], isFetching: false }} />)
    expect(html).to.match(/<div[^>]*role="status"[^>]*><\/div>/)
  })
})

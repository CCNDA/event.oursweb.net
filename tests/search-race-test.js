// 連續搜尋時，舊的回應不可以混進新的結果（2027-01-01，PR #36 第二審抓到）
// 用假的 superagent 控制每個請求什麼時候回來
// 跑法：make test-spec
import { expect } from 'chai'
import React from 'react'
import ReactDOMServer from 'react-dom/server'
import { createStore, combineReducers, applyMiddleware } from 'redux'
import thunk from 'redux-thunk'
import request from 'superagent'
import counterpart from 'counterpart'
import * as reducers from 'src/shared/reducers'
import * as SearchActions from 'src/shared/actions/SearchActions'
import Search from 'src/shared/components/SearchComponent'

const rows = (name, n) => Array.from({ length: n }, (x, i) => ({ id: name + i, title: name + i }))
const names = (store) => store.getState().search.data.map((d) => d.title)

describe('連續搜尋：只收最新一次的回應', function () {
  const origGet = request.get
  let store
  let sent
  const find = (pattern, offset = 0) => sent.filter((r) => r.q.pattern === pattern && +r.q.offset === offset).pop()
  const go = (pattern, offset = 0, limit = 2, reload = true) =>
    store.dispatch(SearchActions.searchPost(pattern, offset, limit, reload))

  beforeEach(function () {
    sent = []
    request.get = () => {
      const r = { q: {} }
      r.query = (o) => { Object.assign(r.q, o); return r }
      r.set = () => r
      r.end = (cb) => { r.ok = (body) => cb(null, { body }); r.fail = (e) => cb(e); sent.push(r) }
      return r
    }
    store = applyMiddleware(thunk)(createStore)(combineReducers(reducers))
  })
  afterEach(function () { request.get = origGet })

  it('A 先回、B 後回：只有 B', function *() {
    const a = go('甲')
    const b = go('乙')
    find('甲').ok(rows('甲', 2)); yield a
    expect(store.getState().search.isFetching).to.equal(true)
    expect(names(store)).to.deep.equal([])
    find('乙').ok(rows('乙', 2)); yield b
    expect(names(store)).to.deep.equal(['乙0', '乙1'])
    expect(store.getState().search.pattern).to.equal('乙')
    expect(store.getState().search.offset).to.equal(2)
  })

  it('B 先回、A 後回：還是只有 B，不會變成找不到', function *() {
    const a = go('甲')
    const b = go('乙')
    find('乙').ok(rows('乙', 1)); yield b
    find('甲').ok(rows('甲', 2)); yield a
    expect(names(store)).to.deep.equal(['乙0'])
    expect(store.getState().search.pattern).to.equal('乙')
    expect(store.getState().search.hasMore).to.equal(false)
  })

  it('舊的那次失敗：不影響新的，先失敗、後失敗都一樣', function *() {
    let a = go('甲')
    let b = go('乙')
    find('甲').fail(new Error('boom')); yield a
    expect(store.getState().search.isFetching).to.equal(true)
    find('乙').ok(rows('乙', 1)); yield b
    expect(names(store)).to.deep.equal(['乙0'])
    a = go('丙')
    b = go('丁')
    find('丁').ok(rows('丁', 1)); yield b
    find('丙').fail(new Error('boom')); yield a
    expect(names(store)).to.deep.equal(['丁0'])
    expect(store.getState().search.errors).to.deep.equal({})
  })

  it('換關鍵字時舊的下一頁還在路上：丟掉，不接到新結果後面', function *() {
    const a = go('甲'); find('甲').ok(rows('甲', 2)); yield a
    const more = go('甲', 2, 2, false)
    const b = go('乙'); find('乙').ok(rows('乙', 2)); yield b
    find('甲', 2).ok(rows('甲頁二', 2)); yield more
    expect(names(store)).to.deep.equal(['乙0', '乙1'])
    expect(store.getState().search.offset).to.equal(2)
  })

  it('同一次搜尋的下一頁照常接在後面', function *() {
    const a = go('甲'); find('甲').ok(rows('甲', 2)); yield a
    const more = go('甲', 2, 2, false)
    find('甲', 2).ok(rows('甲頁二', 1)); yield more
    expect(names(store)).to.deep.equal(['甲0', '甲1', '甲頁二0'])
    expect(store.getState().search.hasMore).to.equal(false)
  })

  it('最新那次失敗：記下錯誤與關鍵字，重搜成功後錯誤清掉', function *() {
    const a = go('甲'); find('甲').fail(new Error('boom')); yield a
    expect(store.getState().search).to.include({ failed: true, errors: 'boom', pattern: '甲', isFetching: false })
    const b = go('甲'); find('甲').ok(rows('甲', 1)); yield b
    expect(store.getState().search.errors).to.deep.equal({})
    expect(names(store)).to.deep.equal(['甲0'])
  })

  it('附近活動失敗後，同一個座標再試會真的重抓', function *() {
    const c = { dist: 10000, lat: 25, lng: 121 }
    const near = () => store.dispatch(SearchActions.nearby(c, 50))
    const last = () => sent[sent.length - 1]
    const a = near(); last().fail(new Error('boom'))
    expect((yield a).pattern).to.deep.equal(c)
    const b = near(); last().ok(rows('近', 1)); yield b
    expect(sent).to.have.length(2)
    expect(store.getState().nearby.data).to.have.length(1)
    expect(yield near()).to.deep.equal({ pattern: c })
    expect(sent).to.have.length(2)
  })
})

describe('錯誤內容是空的也算失敗；附近活動切回原位置（2027-01-01，PR #36 第三審）', function () {
  const origGet = request.get
  const A = { dist: 10000, lat: 25, lng: 121 }
  const B = { dist: 10000, lat: 24, lng: 120 }
  let store
  let sent
  const last = () => sent[sent.length - 1]
  const near = (c) => store.dispatch(SearchActions.nearby(c, 50))
  const state = () => store.getState().nearby

  beforeEach(function () {
    sent = []
    request.get = () => {
      const r = { q: {} }
      r.query = (o) => { Object.assign(r.q, o); return r }
      r.set = () => r
      r.end = (cb) => { r.ok = (body) => cb(null, { body }); r.fail = (e) => cb(e); sent.push(r) }
      return r
    }
    store = applyMiddleware(thunk)(createStore)(combineReducers(reducers))
  })
  afterEach(function () { request.get = origGet })

  const EMPTY = [['空物件', { errors: {} }], ['空陣列', { errors: [] }], ['空字串', { errors: '' }], ['整個是空物件', {}]]
  EMPTY.forEach(([name, body]) => {
    it(`搜尋回${name}的錯誤：畫面說暫時無法搜尋，同一個字能重搜`, function *() {
      const go = () => store.dispatch(SearchActions.searchPost('甲', 0, 20, true))
      const a = go(); last().ok(body); yield a
      expect(store.getState().search).to.include({ failed: true, pattern: '甲', isFetching: false })
      const h = ReactDOMServer.renderToStaticMarkup(
        <Search loadFunc={() => {}} defaultLocale="zh-hant-tw" _T={(k) => k} query="甲" search={store.getState().search} />)
      expect(h).to.contain('role="alert"')
      const b = go(); last().ok(rows('甲', 1)); yield b
      expect(store.getState().search.failed).to.equal(false)
      expect(names(store)).to.deep.equal(['甲0'])
    })
    it(`附近回${name}的錯誤：記成失敗，原來的清單還在`, function *() {
      const a = near(A); last().ok(rows('近', 1)); yield a
      const b = near(B); last().ok(body); yield b
      expect(state()).to.include({ failed: true, isFetching: false })
      expect(state().pattern).to.deep.equal(A)
      expect(state().data).to.have.length(1)
    })
  })

  it('A 成功 → B 失敗 → 回 A：不重抓，也不帶著 B 的錯誤', function *() {
    const a = near(A); last().ok(rows('甲地', 2)); yield a
    const b = near(B); last().fail(new Error('boom')); yield b
    expect(state().failed).to.equal(true)
    expect((yield near(A)).pattern).to.deep.equal(A)
    expect(sent).to.have.length(2)
    expect(state()).to.include({ failed: false, isFetching: false })
    expect(state().errors).to.deep.equal({})
    expect(state().data.map((d) => d.title)).to.deep.equal(['甲地0', '甲地1'])
  })

  ;[['成功', (r) => r.ok(rows('乙地', 1))], ['失敗', (r) => r.fail(new Error('boom'))]].forEach(([how, reply]) => {
    it(`A 成功 → B 還在路上 → 回 A → B 才${how}：還是 A，地圖也不移去 B`, function *() {
      const a = near(A); last().ok(rows('甲地', 2)); yield a
      const b = near(B)
      const pending = last()
      const back = yield near(A)
      expect(back.stale).to.not.equal(true)
      expect(state().isFetching).to.equal(false)
      reply(pending)
      expect((yield b).stale).to.equal(true)
      expect(state()).to.include({ failed: false, isFetching: false })
      expect(state().pattern).to.deep.equal(A)
      expect(state().data.map((d) => d.title)).to.deep.equal(['甲地0', '甲地1'])
    })
  })

  it('B、C 都還在路上，C 先回、B 後回：留 C', function *() {
    const C = { dist: 10000, lat: 23, lng: 120 }
    const b = near(B); const rb = last()
    const c = near(C); const rc = last()
    rc.ok(rows('丙地', 1)); expect((yield c).stale).to.equal(false)
    rb.ok(rows('乙地', 1)); expect((yield b).stale).to.equal(true)
    expect(state().pattern).to.deep.equal(C)
    expect(state().data.map((d) => d.title)).to.deep.equal(['丙地0'])
  })
})

describe('搜尋頁：出錯跟找不到分開講', function () {
  counterpart.registerTranslations('zh-hant-tw', require('src/shared/i18n/zh-hant-tw'))
  const html = (search) => {
    counterpart.setLocale('zh-hant-tw')
    return ReactDOMServer.renderToStaticMarkup(
      <Search loadFunc={() => {}} defaultLocale="zh-hant-tw" _T={(k) => k} query="甲" search={search} />)
  }
  it('失敗：暫時無法搜尋，不說找不到', function () {
    const h = html({ pattern: '甲', data: [], failed: true, errors: 'boom', isFetching: false })
    expect(h).to.contain('暫時無法搜尋，請再試一次')
    expect(h).to.not.contain('找不到符合的活動')
  })
  it('成功但沒有結果：找不到', function () {
    const h = html({ pattern: '甲', data: [], errors: {}, isFetching: false })
    expect(h).to.contain('找不到符合的活動')
    expect(h).to.not.contain('暫時無法搜尋')
  })
})

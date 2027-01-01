// 附近活動與關鍵字搜尋各存各的（2027-01-01）
// 原本共用 search：附近清單載入後會蓋掉搜尋結果，pattern 還會變成座標物件
// 跑法：make test-spec
import { expect } from 'chai'
import { createStore, combineReducers, applyMiddleware } from 'redux'
import thunk from 'redux-thunk'
import request from 'superagent'
import * as reducers from 'src/shared/reducers'
import * as SearchActions from 'src/shared/actions/SearchActions'

const COORD = { dist: 10000, lat: 25.03, lng: 121.51 }
const HITS = [{ id: 'a', title: '聖誕晚會' }]
const NEAR = [{ id: 'b', title: '附近的聚會' }]

describe('附近活動不會蓋掉搜尋結果', function () {
  const origGet = request.get
  let store
  let calls

  beforeEach(function () {
    calls = []
    request.get = () => {
      const q = {}
      const r = {
        query: (o) => { Object.assign(q, o); return r },
        set: () => r,
        end: (cb) => {
          calls.push(q.scope)
          cb(null, { body: q.scope === 'nearby' ? NEAR : HITS })
        }
      }
      return r
    }
    store = applyMiddleware(thunk)(createStore)(combineReducers(reducers))
  })
  afterEach(function () { request.get = origGet })

  it('先搜尋、附近後載完：搜尋字和結果都還在', function *() {
    yield store.dispatch(SearchActions.searchPost('聖誕', 0, 20, true))
    yield store.dispatch(SearchActions.nearby(COORD, 50))
    yield store.dispatch(SearchActions.updateNearbyCenter({ center: { lat: 1, lng: 2 } }))
    const { search, nearby } = store.getState()
    expect(search.pattern).to.equal('聖誕')
    expect(search.data).to.deep.equal(HITS)
    expect(nearby.pattern).to.deep.equal(COORD)
    expect(nearby.data).to.deep.equal(NEAR)
    expect(nearby.center).to.deep.equal({ lat: 1, lng: 2 })
  })

  it('先附近、再搜尋：附近清單不會變成搜尋結果', function *() {
    yield store.dispatch(SearchActions.nearby(COORD, 50))
    yield store.dispatch(SearchActions.searchPost('聖誕', 0, 20, true))
    expect(store.getState().nearby.data).to.deep.equal(NEAR)
    expect(store.getState().search.data).to.deep.equal(HITS)
  })

  it('同一個座標不重抓', function *() {
    yield store.dispatch(SearchActions.nearby(COORD, 50))
    yield store.dispatch(SearchActions.nearby(COORD, 50))
    expect(calls).to.deep.equal(['nearby'])
  })
})

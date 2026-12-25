// 前台畫面：token 裡沒有會員 id 時，新增／修改／刪除活動與會員資料要停在 reject，不可再把請求送出去
// （票 1221776671685106「src/shared/actions：token 無效時 reject 後沒有 return，仍送出 POST/PUT」）
// 做法：把 superagent 的 post／put／del／get 換成計數器，用「沒有 id」的 token 走畫面的 action，
// 確認請求一次都沒送出、畫面收到 FAILED。
// 陰性對照：拿掉 action 裡 reject 前面的 return，計數器會變成 1（uid 是 undefined 的請求被送出），本測試會紅。
import { expect } from 'chai'
import request from 'superagent'
import jwt from 'jsonwebtoken'
import * as PostActions from 'src/shared/actions/PostActions'
import * as UserActions from 'src/shared/actions/UserActions'
import {
  CREATE_POST_FAILED,
  UPDATE_POST_FAILED,
  REMOVE_POST_FAILED,
  CHANGE_PASS_USER_FAILED,
  CHANGE_INFO_USER_FAILED,
  GET_INFO_USER_FAILED
} from 'src/shared/constants/ActionTypes'

// 解得開、但裡面沒有 id 的 token（jwtDecode 不驗簽章，所以 secret 隨便給）
const NO_ID_TOKEN = jwt.sign({ email: 'member@example.com' }, 'test-only-secret')

function makeDispatch (log) {
  const getState = () => ({ auth: { token: NO_ID_TOKEN } })
  const dispatch = action => {
    if (typeof action === 'function') return action(dispatch, getState)
    log.push(action)
    return action
  }
  return dispatch
}

// 假的 superagent 鏈：每個方法都回自己，end 回一個看起來成功的假回應
function fakeChain () {
  const chain = {}
  ;[ 'set', 'send', 'query', 'attach' ].forEach(m => { chain[m] = () => chain })
  chain.end = cb => cb(null, { body: { uid: 1, email: 'x@example.com', ocname: 'x' } })
  return chain
}

// 表單給齊，免得 reject 之後的程式碼因為缺欄位先丟例外、把漏洞蓋掉
const postArgs = {
  value: { title: 't', startDate: '2026-12-25', endDate: '2026-12-26' },
  regValue: { openDate: '2026-12-01', closeDate: '2026-12-24', url: '' },
  upload: [],
  map: null,
  ocname: 'x'
}

describe('前台 actions：token 沒有會員 id 時不可送出請求', function () {
  const orig = {
    post: request.post,
    put: request.put,
    del: request.del,
    get: request.get
  }
  const origLocalStorage = global.localStorage
  let calls

  beforeEach(function () {
    calls = []
    ;[ 'post', 'put', 'del', 'get' ].forEach(m => {
      request[m] = url => { calls.push([ m, url ]); return fakeChain() }
    })
    global.localStorage = { getItem: () => NO_ID_TOKEN }
  })

  afterEach(function () {
    Object.keys(orig).forEach(m => { request[m] = orig[m] })
    global.localStorage = origLocalStorage
  })

  it('PostActions.submit（新增活動）：不送 POST，回 CREATE_POST_FAILED', function *() {
    const log = []
    yield makeDispatch(log)(PostActions.submit(postArgs))
    expect(calls).to.deep.equal([])
    expect(log.map(a => a.type)).to.include(CREATE_POST_FAILED)
  })

  it('PostActions.modify（修改活動）：不送 PUT，回 UPDATE_POST_FAILED', function *() {
    const log = []
    yield makeDispatch(log)(PostActions.modify({ id: 'abc', ...postArgs }))
    expect(calls).to.deep.equal([])
    expect(log.map(a => a.type)).to.include(UPDATE_POST_FAILED)
  })

  it('PostActions.modify（forceRing，用 ring token）：不送 PUT，回 UPDATE_POST_FAILED', function *() {
    const log = []
    yield makeDispatch(log)(PostActions.modify({ id: 'abc', forceRing: true, ...postArgs }))
    expect(calls).to.deep.equal([])
    expect(log.map(a => a.type)).to.include(UPDATE_POST_FAILED)
  })

  it('PostActions.remove（刪除活動）：不送 DELETE，回 REMOVE_POST_FAILED', function *() {
    const log = []
    yield makeDispatch(log)(PostActions.remove('abc'))
    expect(calls).to.deep.equal([])
    expect(log.map(a => a.type)).to.include(REMOVE_POST_FAILED)
  })

  it('UserActions.changePassword（改密碼）：不送 PUT，回 CHANGE_PASS_USER_FAILED', function *() {
    const log = []
    yield makeDispatch(log)(UserActions.changePassword({ password: 'secret123' }))
    expect(calls).to.deep.equal([])
    expect(log.map(a => a.type)).to.include(CHANGE_PASS_USER_FAILED)
  })

  it('UserActions.changeInfo（改會員資料）：不送 PUT，回 CHANGE_INFO_USER_FAILED', function *() {
    const log = []
    yield makeDispatch(log)(UserActions.changeInfo({ ocname: 'x', email: '' }))
    expect(calls).to.deep.equal([])
    expect(log.map(a => a.type)).to.include(CHANGE_INFO_USER_FAILED)
  })

  it('UserActions.getInfo（讀會員資料）：不送 GET，回 GET_INFO_USER_FAILED', function *() {
    const log = []
    yield makeDispatch(log)(UserActions.getInfo())
    expect(calls).to.deep.equal([])
    expect(log.map(a => a.type)).to.include(GET_INFO_USER_FAILED)
  })
})

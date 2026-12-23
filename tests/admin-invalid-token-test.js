// 後台畫面：token 不是管理者時，send／remove 要停在 reject，不可再把請求送出去
// （票 1221545442849546「活動網後台：token 無效時 send／remove 沒有停下仍送出請求」，小布 12/16 審 cc8c5bb 提出）
// 做法：把 superagent 的 post／del 換成計數器，用「非管理者」的 token 走畫面的 action，
// 確認請求一次都沒送出、畫面收到 FAILED。
// 陰性對照：拿掉 action 裡 reject 前面的 return，計數器會變成 1，本測試會紅。
import { expect } from 'chai'
import request from 'superagent'
import jwtHelper from 'src/server/jwt-helper'
import * as AdminActions from 'src/client/admin/actions/AdminActions'
import {
  CREATE_ADMIN_FAILED,
  DELETE_ADMIN_FAILED
} from 'src/client/admin/constants/ActionTypes'

function makeDispatch (log) {
  const dispatch = action => {
    if (typeof action === 'function') return action(dispatch, () => ({}))
    log.push(action)
    return action
  }
  return dispatch
}

// 假的 superagent 鏈：每個方法都回自己，end 回一個成功的假回應
function fakeChain () {
  const chain = {}
  ;[ 'set', 'send', 'query' ].forEach(m => { chain[m] = () => chain })
  chain.end = cb => cb(null, { body: { email: 'x@example.com' } })
  return chain
}

describe('admin 畫面：token 不是管理者時不可送出請求', function () {
  const origPost = request.post
  const origDel = request.del
  const origLocalStorage = global.localStorage
  let calls

  beforeEach(function () {
    calls = []
    request.post = url => { calls.push([ 'post', url ]); return fakeChain() }
    request.del = url => { calls.push([ 'del', url ]); return fakeChain() }
    // 一般會員的 token（沒有 isAdmin）
    const token = jwtHelper({ id: 1, email: 'member@example.com' }, false)
    global.localStorage = { getItem: () => token }
  })

  afterEach(function () {
    request.post = origPost
    request.del = origDel
    global.localStorage = origLocalStorage
  })

  it('submit（新增管理者）：不送 POST，回 CREATE_ADMIN_FAILED', function *() {
    const log = []
    yield makeDispatch(log)(AdminActions.submit({ email: 'new@example.com', password: 'secret123' }))
    expect(calls).to.deep.equal([])
    expect(log.map(a => a.type)).to.include(CREATE_ADMIN_FAILED)
  })

  it('deport（刪除管理者）：不送 DELETE，回 DELETE_ADMIN_FAILED', function *() {
    const log = []
    yield makeDispatch(log)(AdminActions.deport('abc'))
    expect(calls).to.deep.equal([])
    expect(log.map(a => a.type)).to.include(DELETE_ADMIN_FAILED)
  })
})

import LOCAL_PATH from 'shared/utils/localpath'
import request from 'superagent'
import jwtDecode from 'jwt-decode'
import { isArray, isEmpty } from 'lodash'
import moment from 'moment'
import {
  LIST_ADMIN_RELOADED,
  LIST_ADMIN_STARTED,
  LIST_ADMIN_COMPLETED,
  LIST_ADMIN_FAILED,
  BLOCK_ADMIN_STARTED,
  BLOCK_ADMIN_COMPLETED,
  BLOCK_ADMIN_FAILED,
  CREATE_ADMIN_STARTED,
  CREATE_ADMIN_COMPLETED,
  CREATE_ADMIN_FAILED,
  DELETE_ADMIN_STARTED,
  DELETE_ADMIN_COMPLETED,
  DELETE_ADMIN_FAILED,
  CHANGE_PASS_ADMIN_STARTED,
  CHANGE_PASS_ADMIN_COMPLETED,
  CHANGE_PASS_ADMIN_FAILED
} from 'client/admin/constants/ActionTypes'
import { getToken } from 'client/admin/actions/AuthActions'

async function fetchAll (offset, limit, keyword, status) {
  return new Promise((resolve, reject) => {
    const token = getToken()
    const user = jwtDecode(token)
    if (!user || !user.isAdmin) return reject('invalid token')

    request
      .get(LOCAL_PATH + '/api/admin/v1/admins')
      .set('Accept', 'application/json')
      .set('Authorization', 'JWT ' + token)
      .query({ offset: offset })
      .query({ limit: limit })
      .query({ keyword: keyword })
      .query({ status: status })
      .set('Accept', 'application/json')
      .end(function (err, res) {
        if (!err && res.body) {
          resolve(res.body)
        } else {
          reject(err)
        }
      })
  })
}

async function send (form, token) {
  return new Promise((resolve, reject) => {
    const user = jwtDecode(token)
    if (!user || !user.isAdmin) return reject('invalid token')
    request
      .post('/api/admin/v1/admins')
      .set('Accept', 'application/json')
      .set('Authorization', 'JWT ' + token)
      .send(form)
      .end(function (err, res) {
        if (!err && res.body) {
          resolve(res.body)
        } else {
          reject(err)
        }
      })
  })
}

async function update (form, token) {
  return new Promise((resolve, reject) => {
    const user = jwtDecode(token)
    if (!user || !user.isAdmin) return reject('invalid token')

    request
      .put('/api/admin/v1/admins/' + form.id)
      .set('Accept', 'application/json')
      .set('Authorization', 'JWT ' + token)
      .send(form)
      .end(function (err, res) {
        if (!err && res.body) {
          resolve(res.body)
        } else {
          reject(err)
        }
      })
  })
}

async function remove (id, token) {
  return new Promise((resolve, reject) => {
    const user = jwtDecode(token)
    if (!user || !user.isAdmin) return reject('invalid token')
    request
      .del('/api/admin/v1/admins/' + id)
      .set('Accept', 'application/json')
      .set('Authorization', 'JWT ' + token)
      .end(function (err, res) {
        if (!err && res.body) {
          resolve(res.body)
        } else {
          reject(err)
        }
      })
  })
}

// 2026-12-12：把後台 API 的失敗回應整理成一句給人看的話（票「管理者停用／刪除失敗時畫面沒有錯誤提示」）。
// 後台回錯的樣子有幾種：
//   403／404／500：superagent 的 err.response.body = { errors: [ { message } ] }
//   200 參數檢查失敗：body = [ { message, field, code } ]
//   200 但內容不對（例如 {}）：沒有訊息
// 原本 catch 只留 err.message（"Forbidden" 之類），後台寫的「不能停用或刪除自己」就不見了。
const DEFAULT_ERROR = '操作失敗，請重新整理後再試一次'

function messagesOf (list) {
  return list
    .map(e => (typeof e === 'string' ? e : (e && e.message) || ''))
    .filter(m => !!m)
}

export function errorMessageOf (errOrBody) {
  if (!errOrBody) return DEFAULT_ERROR
  if (typeof errOrBody === 'string') return errOrBody

  // superagent 錯誤：先看後台回的內容
  if (errOrBody.response) {
    const fromBody = errorMessageOf(errOrBody.response.body)
    if (fromBody !== DEFAULT_ERROR) return fromBody
    const status = errOrBody.status || errOrBody.response.status
    return status ? `${DEFAULT_ERROR}（HTTP ${status}）` : DEFAULT_ERROR
  }

  if (isArray(errOrBody)) {
    const msgs = messagesOf(errOrBody)
    return msgs.length ? msgs.join('；') : DEFAULT_ERROR
  }
  if (isArray(errOrBody.errors)) {
    const msgs = messagesOf(errOrBody.errors)
    if (msgs.length) return msgs.join('；')
  } else if (typeof errOrBody.errors === 'string' && errOrBody.errors) {
    return errOrBody.errors
  }
  // 連不上伺服器之類（沒有 response）的 Error
  if (errOrBody instanceof Error && errOrBody.message) return errOrBody.message
  return DEFAULT_ERROR
}

export function blockAdmins (form) {
  return async dispatch => {
    dispatch({ type: BLOCK_ADMIN_STARTED })
    try {
      const token = getToken()
      const res = await send(form, token)
      if (res.done) {
        return dispatch({
          type: BLOCK_ADMIN_COMPLETED
        })
      } else {
        return dispatch({
          type: BLOCK_ADMIN_FAILED,
          errors: errorMessageOf(res)
        })
      }
    } catch (err) {
      return dispatch({
        type: BLOCK_ADMIN_FAILED,
        errors: errorMessageOf(err)
      })
    }
  }
}

export function fetchList ({ offset=0, limit=5, status=0, keyword='', reload=false }) {
  return async (dispatch, getState) => {
    if (reload) {
      dispatch({ type: LIST_ADMIN_RELOADED })
    }

    dispatch({ type: LIST_ADMIN_STARTED })

    try {
      const items = await fetchAll(offset, limit, keyword, status)
      if (typeof items.rows !== 'undefined' && isArray(items.rows)) {
        return dispatch({
          type: LIST_ADMIN_COMPLETED,
          items: items.rows,
          count: items.count,
          offset: offset,
          limit: limit,
          status: status,
          keyword: keyword
        })
      } else {
        return dispatch({
          type: LIST_ADMIN_FAILED,
          errors: items.errors ? items.errors : items
        })
      }
    } catch (err) {
      return dispatch({
        type: LIST_ADMIN_FAILED,
        errors: err.message
      })
    }
  }
}

export function submit (form) {
  return async dispatch => {
    try {
      const token = getToken()
      const res = await send(form, token)
      if (res.email) {
        return dispatch({
          type: CREATE_ADMIN_COMPLETED,
          admin: res
        })
      } else {
        return dispatch({
          type: CREATE_ADMIN_FAILED,
          errors: res.errors ? res.errors : res
        })
      }
    } catch (err) {
      return dispatch({
        type: CREATE_ADMIN_FAILED,
        errors: err.message
      })
    }
  }
}

export function changePassword (form) {
  return async dispatch => {
    dispatch({ type: CHANGE_PASS_ADMIN_STARTED })
    try {
      const token = getToken()
      const res = await update(form, token)
      if (res.email) {
        return dispatch({
          type: CHANGE_PASS_ADMIN_COMPLETED,
          admin: res
        })
      } else {
        return dispatch({
          type: CHANGE_PASS_ADMIN_FAILED,
          errors: res.errors ? res.errors : res
        })
      }
    } catch (err) {
      return dispatch({
        type: CHANGE_PASS_ADMIN_FAILED,
        errors: err.message
      })
    }
  }
}

export function deport (id) {
  return async dispatch => {
    dispatch({ type: DELETE_ADMIN_STARTED })
    try {
      const token = getToken()
      const admin = await remove(id, token)

      if (admin.email) {
        return dispatch({
          type: DELETE_ADMIN_COMPLETED
        })
      } else {
        return dispatch({
          type: DELETE_ADMIN_FAILED,
          errors: errorMessageOf(admin)
        })
      }
    } catch (err) {
      return dispatch({
        type: DELETE_ADMIN_FAILED,
        errors: errorMessageOf(err)
      })
    }
  }
}

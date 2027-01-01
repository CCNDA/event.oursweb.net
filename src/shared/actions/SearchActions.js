import LOCAL_PATH from 'shared/utils/localpath'
import request from 'superagent'
import { isArray } from 'lodash'
import {
  SEARCH_POST_RELOADED,
  SEARCH_POST_STARTED,
  SEARCH_POST_COMPLETED,
  SEARCH_POST_FAILED,
  SEARCH_NEARBY_RELOADED,
  SEARCH_NEARBY_STARTED,
  SEARCH_NEARBY_COMPLETED,
  SEARCH_NEARBY_FAILED,
  SEARCH_NEARBY_CACHED,
  SEARCH_UPDATE_CENTER_COMPLETED
} from 'shared/constants/ActionTypes'

async function search (scope, pattern, offset, limit) {
  return new Promise((resolve, reject) => {
    request
      .get(LOCAL_PATH + '/api/v1/searches')
      .query({ offset: offset })
      .query({ limit: limit })
      .query({ scope: scope })
      .query({ pattern: pattern })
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

// 每次搜尋（含載入下一頁）、每次抓附近活動各一個編號，store 只收最新那一次的回應：
// 先搜 A 馬上改搜 B 時，A 晚回來不能接到 B 後面，也不能把畫面變成「找不到」（2027-01-01，PR #36 第二審）
let lastRequestId = 0

const FAILED_MESSAGE = 'search failed'

export function searchPost (pattern, offset=0, limit=10, reload=false) {
  return async (dispatch, getState) => {
    /* cache service */
    let _pattern = getState().search.pattern
    if (!reload && offset <= 0 && _pattern === pattern) {
      return null
    }

    if (reload) {
      dispatch({ type: SEARCH_POST_RELOADED })
    }

    const requestId = ++lastRequestId
    dispatch({ type: SEARCH_POST_STARTED, requestId })
    try {
      const data = await search('post', pattern, offset, limit)
      if (isArray(data)) {
        return dispatch({
          type: SEARCH_POST_COMPLETED,
          requestId,
          pattern: pattern,
          data: data,
          offset: offset,
          limit: limit
        })
      } else {
        return dispatch({
          type: SEARCH_POST_FAILED,
          requestId,
          pattern: pattern,
          errors: (data && data.errors) || FAILED_MESSAGE
        })
      }
    } catch (err) {
      return dispatch({
        type: SEARCH_POST_FAILED,
        requestId,
        pattern: pattern,
        errors: (err && err.message) || FAILED_MESSAGE
      })
    }
  }
}

// 回傳的 stale＝true：等回應的時候使用者已經換到別的位置，呼叫的地方不要再把地圖移過去
export function nearby (pattern, limit=30, reload=false) {
  return async (dispatch, getState) => {
    const requestId = ++lastRequestId

    /* cache service */
    let _pattern = getState().nearby.pattern
    if (!reload
        && _pattern.lat === pattern.lat
        && _pattern.lng === pattern.lng
        && _pattern.dist === pattern.dist) {
      // 用手上這份：清掉上一個位置留下的錯誤，還在路上的別的位置也作廢
      dispatch({ type: SEARCH_NEARBY_CACHED, requestId })
      return { pattern: _pattern }   // 呼叫的地方會用 pattern 把地圖移回這個位置
    }

    if (reload) {
      dispatch({ type: SEARCH_NEARBY_RELOADED })
    }

    dispatch({ type: SEARCH_NEARBY_STARTED, requestId })
    const finish = (action) => {
      const stale = getState().nearby.requestId !== requestId
      return { ...dispatch({ ...action, requestId, pattern }), stale }
    }
    try {
      const data = await search('nearby', JSON.stringify(pattern), 0, limit)
      if (isArray(data)) {
        return finish({
          type: SEARCH_NEARBY_COMPLETED,
          data: data,
          offset: 0,
          limit: limit
        })
      } else {
        return finish({
          type: SEARCH_NEARBY_FAILED,
          errors: (data && data.errors) || FAILED_MESSAGE
        })
      }
    } catch (err) {
      return finish({
        type: SEARCH_NEARBY_FAILED,
        errors: (err && err.message) || FAILED_MESSAGE
      })
    }
  }
}

export function updateNearbyCenter ({ center }) {
  return async (dispatch, getState) => {
    return dispatch({
      type: SEARCH_UPDATE_CENTER_COMPLETED,
      center: center
    })
  }
}

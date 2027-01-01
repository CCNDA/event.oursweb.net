// 附近活動（右側清單、/nearby 地圖）自己一格，不跟關鍵字搜尋共用（2027-01-01）
// 原本放在 search：每頁載入後附近清單會把座標物件寫進 search.pattern、把結果寫進 search.data，
// 搜尋結果被蓋掉，從站內點進 /search 還會因為 pattern 不是字串而整頁卡住
import {
  SEARCH_NEARBY_RELOADED,
  SEARCH_NEARBY_STARTED,
  SEARCH_NEARBY_COMPLETED,
  SEARCH_NEARBY_FAILED,
  SEARCH_NEARBY_CACHED,
  SEARCH_UPDATE_CENTER_COMPLETED
} from 'shared/constants/ActionTypes'
import { createReducer } from 'shared/utils/redux-utils'

const initialState = {
  requestId: 0,
  failed: false,   // 跟 SearchStore 一樣：失敗另外記，不看 errors 是不是空的
  errors: {},
  pattern: '',
  data: [],
  isFetching: false,
  hasMore: true,
  limit: 0,
  center: { lat: null, lng: null }
}

export default createReducer(initialState, {
  [SEARCH_NEARBY_RELOADED]: () => (initialState),
  [SEARCH_NEARBY_STARTED]: (state, action) => ({
    requestId: action.requestId,
    failed: false,
    errors: {},
    isFetching: true
  }),
  // 切回手上已經有的位置：沒有送請求，但前一個位置的錯誤、還在路上的請求都不算數了
  [SEARCH_NEARBY_CACHED]: (state, action) => ({
    requestId: action.requestId,
    failed: false,
    errors: {},
    isFetching: false
  }),
  // 不是最新那一次的回應（成功或失敗）都丟掉
  [SEARCH_NEARBY_COMPLETED]: (state, action) => {
    if (action.requestId !== state.requestId) return {}
    return {
      failed: false,
      errors: {},
      hasMore: false,
      isFetching: false,
      data: action.data,
      limit: action.limit,
      pattern: action.pattern
    }
  },
  // 失敗不記座標：pattern 留著上一次成功的，同一個座標再試才會真的重抓
  [SEARCH_NEARBY_FAILED]: (state, action) => {
    if (action.requestId !== state.requestId) return {}
    return {
      failed: true,
      errors: action.errors,
      isFetching: false,
      hasMore: false
    }
  },
  [SEARCH_UPDATE_CENTER_COMPLETED]: (state, action) => {
    return {
      center: action.center
    }
  }
})

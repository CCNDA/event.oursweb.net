import {
  SEARCH_POST_RELOADED,
  SEARCH_POST_STARTED,
  SEARCH_POST_COMPLETED,
  SEARCH_POST_FAILED
} from 'shared/constants/ActionTypes'
import { createReducer } from 'shared/utils/redux-utils'

const initialState = {
  requestId: 0,
  errors: {},
  pattern: '',
  data: [],
  isFetching: false,
  hasMore: true,
  offset: 0,
  limit: 0
}

export default createReducer(initialState, {
  [SEARCH_POST_RELOADED]: () => (initialState),
  [SEARCH_POST_STARTED]: (state, action) => ({
    errors: {},
    requestId: action.requestId,
    isFetching: true
  }),
  // 不是最新那一次搜尋的回應（成功或失敗）都丟掉
  [SEARCH_POST_COMPLETED]: (state, action) => {
    if (action.requestId !== state.requestId) return {}
    return {
      errors: {},
      isFetching: false,
      data: state.data.concat(action.data),
      offset: state.offset + action.limit,
      limit: action.limit,
      hasMore: action.data.length === action.limit,
      pattern: action.pattern
    }
  },
  [SEARCH_POST_FAILED]: (state, action) => {
    if (action.requestId !== state.requestId) return {}
    return {
      errors: action.errors,
      isFetching: false,
      hasMore: false,
      pattern: action.pattern
    }
  }
})

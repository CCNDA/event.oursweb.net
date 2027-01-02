import React, { Component, PropTypes } from 'react'
import Search from './SearchComponent'
import { connect } from 'react-redux'
import * as SearchActions from '../actions/SearchActions'
import { updateTitle } from '../actions/LocaleActions'
import Helmet from 'react-helmet'
import connectI18n from 'shared/components/addon/connect-i18n'
import { normalizeQuery } from 'shared/utils/search-query'
import { tongwenAutoStr } from 'shared/utils/tongwen'

// /search?q=關鍵字：網址上的 q 決定要搜什麼（2026-12-25）
// 原本這頁不看網址，只顯示 store 裡上一次的結果；直接開 /search 時 pattern 是空字串，
// 捲動載入用 %% 搜全部，於是永遠列出開始日最晚的幾則長期公告
// SSR 的 location 沒解析 query（伺服器端 history 沒套 useQueries），改看 store.query（appView 放的 koa this.query，
// CalHandler 也是這樣讀 ?day=）；前端路由的 location.query 有值
export function queryFromLocation (location, store) {
  if (location && location.query) return normalizeQuery(location.query.q)
  return normalizeQuery(store && store.query && store.query.q)
}

// 具名匯出給單元測試用（tests/search-q-refetch-test.js）；頁面照舊用下面 connect 過的 default
export class SearchHandler extends Component {

  static propTypes = {
    dispatch: PropTypes.func.isRequired,
    location: PropTypes.object,
    search: PropTypes.object.isRequired,
    _T: PropTypes.func.isRequired
  }

  static contextTypes = {
    store: PropTypes.object.isRequired,
    history: PropTypes.object
  }

  constructor (props) {
    super(props)
  }

  componentWillMount () {
    const { dispatch } = this.props

    dispatch(updateTitle('title.search'))
    this.runQuery(queryFromLocation(this.props.location, this.context.store))
  }

  componentWillReceiveProps (nextProps) {
    const next = queryFromLocation(nextProps.location, this.context.store)
    // 上一次搜尋失敗時，同一個關鍵字再送出一次（網址一樣、location 換新）也要重搜
    const retry = nextProps.location !== this.props.location && nextProps.search.failed
    if (retry || next !== queryFromLocation(this.props.location, this.context.store)) {
      this.runQuery(next)
    }
  }

  // 關鍵字跟 store 裡的不一樣才重搜（reload 會清掉舊結果，避免新舊結果接在一起）；
  // SSR 已經搜過、前端接手時 pattern 相同就不重打 API
  runQuery (q) {
    const { dispatch, search } = this.props
    if (!q) return
    if (search && search.pattern === q && !search.isFetching && !search.failed) return
    const { store: { resolver } } = this.context
    const run = (...args) => dispatch(SearchActions.searchPost(...args))
    if (resolver) {
      resolver.resolve(run, q, 0, 20, true)
    } else {
      run(q, 0, 20, true)
    }
  }

  handleSearch = (input) => {
    const q = normalizeQuery(tongwenAutoStr(input || '', 'zh-hant-tw'))
    const { history } = this.context
    if (history && process.env.BROWSER) {
      history.pushState(null, '/search', q ? { q } : {})
    }
  }

  loadFunc = () => {
    const { dispatch, search } = this.props
    const q = queryFromLocation(this.props.location, this.context.store)
    // 沒有關鍵字、或 store 裡是別的關鍵字就不捲動載入
    if (!q || search.pattern !== q) return

    dispatch(SearchActions
      .searchPost(search.pattern, search.offset, search.limit))
  }

  render () {
    const { _T } = this.props
    const title = _T('title.search')
    const defaultTitle = _T('title.site')

    return (
      <div>
        <Helmet title={`${title} | ${defaultTitle}`} />
        <Search
          {...this.props}
          query={queryFromLocation(this.props.location, this.context.store)}
          onSearch={this.handleSearch}
          loadFunc={this.loadFunc} />
      </div>
    )
  }
}

export default connect(state => ({
  search: state.search
}))(connectI18n()(SearchHandler))

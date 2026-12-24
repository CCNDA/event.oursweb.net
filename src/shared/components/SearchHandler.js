import React, { Component, PropTypes } from 'react'
import Search from './SearchComponent'
import { connect } from 'react-redux'
import * as SearchActions from '../actions/SearchActions'
import { updateTitle } from '../actions/LocaleActions'
import Helmet from 'react-helmet'
import connectI18n from 'shared/components/addon/connect-i18n'

// 網址的 ?q=：字串、去頭尾空白、最多 100 字；其他（陣列、空的）→ null
// query：伺服器端是 store.query（appView 放的 koa this.query，跟 CalHandler 同一條路），瀏覽器端是 location.query
export function searchQuery (query) {
  const q = query && query.q
  if (typeof q !== 'string') return null
  const t = q.trim().slice(0, 100)
  return t || null
}

class SearchHandler extends Component {

  static propTypes = {
    dispatch: PropTypes.func.isRequired,
    search: PropTypes.object.isRequired,
    _T: PropTypes.func.isRequired,
    location: PropTypes.object
  }

  static contextTypes = {
    store: PropTypes.object.isRequired
  }

  constructor (props) {
    super(props)
  }

  componentWillMount () {
    const { dispatch } = this.props

    dispatch(updateTitle('title.search'))

    // B4：/search?q=關鍵字（首頁 WebSite 結構化資料的 SearchAction 用）→ 一進來就搜，伺服器端也先搜好
    const loc = this.props.location
    const q = searchQuery((loc && loc.query && loc.query.q !== undefined) ? loc.query : this.context.store.query)
    if (q) {
      const { store: { resolver } } = this.context
      resolver.resolve((...args) => dispatch(SearchActions.searchPost(...args)), q, 0, 20, true)
    }
  }

  loadFunc = () => {
    const { dispatch, search } = this.props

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
          loadFunc={this.loadFunc} />
      </div>
    )
  }
}

export default connect(state => ({
  search: state.search
}))(connectI18n()(SearchHandler))

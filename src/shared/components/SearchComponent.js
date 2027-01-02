import React, { Component, PropTypes } from 'react'
import { Link } from 'react-router'
import { isEmpty } from 'lodash'
import Cards from 'shared/components/wall/PostCards'
import { tongwenAutoStr } from 'shared/utils/tongwen'

export default class Search extends Component {

  static propTypes = {
    loadFunc: PropTypes.func.isRequired,
    onSearch: PropTypes.func,
    query: PropTypes.string,
    search: PropTypes.object.isRequired,
    defaultLocale: PropTypes.string.isRequired,
    _T: PropTypes.func.isRequired
  }

  static defaultProps = {
    query: ''
  }

  constructor (props) {
    super(props)
    this.state = { userInput: props.query || '' }
  }

  componentWillReceiveProps (nextProps) {
    if (nextProps.query !== this.props.query) {
      this.setState({ userInput: nextProps.query || '' })
    }
  }

  handleChange = (event) => {
    this.setState({ userInput: event.target.value })
  }

  // 沒有 JS（或 JS 還沒載入）時表單照一般 GET /search?q= 送出；有 JS 時改走前端路由
  handleSubmit = (event) => {
    if (process.env.BROWSER && this.props.onSearch) {
      event.preventDefault()
      this.props.onSearch(this.state.userInput)
    }
  }

  render () {
    const Translate = require('react-translate-component')
    const { search, loadFunc, query, _T } = this.props
    const loading = !!search.isFetching
    // store 裡的結果是這個關鍵字的才顯示（換關鍵字時不顯示上一個的）
    const isCurrent = !!query && search.pattern === query
    const failed = isCurrent && !loading && !!search.failed
    const data = isCurrent && Array.isArray(search.data) ? search.data : []

    return (
      <main className="ui has-header grid centered container">
        <div className="sixteen wide tablet twelve wide computer column">
          <div className="row">
            <form
              className="ui form search-page-form"
              role="search"
              action="/search"
              method="get"
              onSubmit={this.handleSubmit}>
              <div className="ui fluid action input">
                <input
                  type="search"
                  name="q"
                  id="search-page-input"
                  aria-label={_T('search.label')}
                  placeholder={_T('search_input.placeholder')}
                  maxLength={100}
                  autoComplete="off"
                  value={this.state.userInput}
                  onChange={this.handleChange}
                />
                <button
                  type="submit"
                  className="ui orange icon button"
                  aria-label={_T('search.submit')}>
                  <i className="search icon" aria-hidden="true"></i>
                </button>
              </div>
            </form>
          </div>
          {/* 即時區：同一頁換關鍵字（前進／後退、重新搜尋）時讀屏軟體會念出新標題與「找不到」；
              區塊一直都在，只換內容，才念得到 */}
          <div className="row" role="status" aria-live="polite" aria-atomic="true">
            {query
              && (<h4>
                <Translate
                  content="search.title"
                  keyword={tongwenAutoStr(query, this.props.defaultLocale)}/>
              </h4>)}
            {/* 失敗不念「找不到」：下面另有 role="alert" 會念「暫時無法搜尋」 */}
            {!!query && !loading && !failed && isEmpty(data)
              && (<Translate content="search.empty" className="sr-only" />)}
          </div>
          <div className="row">
            {!query && (
              <div className="ui segment basic center aligned search-prompt">
                <Translate content="search.prompt" />
              </div>
            )}
            {isCurrent && !isEmpty(data) && (
              <Cards
                posts={data}
                loadFunc={loadFunc}
                hasMore={!!search.hasMore}
                isFetching={loading}
                diff={118}
                defaultLocale={this.props.defaultLocale}
              />
            )}
            {!!query && loading && isEmpty(data) && (
              <div className="ui segment basic has-header">
                <div className="ui active inverted dimmer">
                  <div className="ui text loader"></div>
                </div>
              </div>
            )}
            {failed && (
              <div className="ui segment basic center aligned search-empty" role="alert">
                <p><Translate content="search.error" /></p>
              </div>
            )}
            {!!query && !loading && !failed && isEmpty(data) && (
              <div className="ui segment basic center aligned search-empty">
                <p><Translate content="search.empty" /></p>
                <p>
                  <Link to="/home"><Translate content="search.back" /></Link>
                  {'　'}
                  <Link to="/w/cal"><Translate content="search.cal" /></Link>
                </p>
              </div>
            )}
          </div>
        </div>
      </main>
    )
  }
}

import React, { Component, PropTypes } from 'react'
import ReactDOM from 'react-dom'
import { Link } from 'react-router'
import LocaleSwitcher from './LocaleSwitcher'
import Sidebar from './Sidebar'
import RightSidebar from './RightSidebar'
import NearbyList from './NearbyList'
import classNames from 'classnames'
import { tongwenAutoStr } from 'shared/utils/tongwen'
import { normalizeQuery } from 'shared/utils/search-query'

export default class Header extends Component {

  static propTypes = {
    dispatch: PropTypes.func,
    searchPost: PropTypes.func.isRequired,
    sync: PropTypes.func.isRequired,
    auth: PropTypes.object.isRequired,
    search: PropTypes.object.isRequired,
    _T: PropTypes.func
  }

  static contextTypes = {
    history: PropTypes.object.isRequired
  }

  static defaultProps = {
    _T: (key) => key
  }

  constructor (props) {
    super(props)

    this.state = { userInput: '', hideSearchBox: true, isOpen: false, isRightOpen: false }

    this.releaseTimeout = undefined
    this.searchboxTimeout = undefined
  }

  componentWillUnmount () {
    clearTimeout(this.releaseTimeout)
    clearTimeout(this.searchboxTimeout)
  }

  closeMenu = () => {
    this.setState({ isOpen: false })
  }

  closeRightMenu = () => {
    this.setState({ isRightOpen: false })
  }

  handleChange = (event) => {
    this.setState({ userInput: event.target.value })
  }

  // 手機版：焦點離開整個搜尋表單才收起（2027-01-01，原本只看輸入框失焦，
  // 用鍵盤 Tab 到放大鏡按鈕 300 毫秒後整塊被收掉，按鈕按不到）。
  // 延遲一下再判斷：失焦當下新焦點還沒定；而且點放大鏡時不能先把按鈕藏起來，不然點擊會落空
  handleFormBlur = (event) => {
    const form = event.currentTarget
    clearTimeout(this.releaseTimeout)
    this.releaseTimeout = setTimeout(() => {
      if (form.contains(document.activeElement)) return
      this.setState({ hideSearchBox: true })
    }, 300)
  }

  // 焦點回到表單裡就取消還沒執行的收合
  handleFormFocus = () => {
    clearTimeout(this.releaseTimeout)
  }

  // 送出（Enter 或放大鏡按鈕都走表單 submit）：到 /search?q=關鍵字，由搜尋頁照網址搜尋。
  // 沒填關鍵字就開搜尋頁（頁上有輸入框），不再什麼都不做
  doSubmit = () => {
    const q = normalizeQuery(tongwenAutoStr(this.state.userInput || '', 'zh-hant-tw'))
    if (process.env.BROWSER) {
      // 桌機、手機兩列各有一份搜尋框，ref 只會指到其中一個 → 直接讓目前焦點失焦
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur()
      this.context.history.pushState(null, '/search', q ? { q } : {})
    }
  }

  // 有 JS 時攔下來走前端路由；沒 JS 時表單照一般 GET /search?q= 送出
  handleSearchSubmit = (event) => {
    if (process.env.BROWSER) {
      event.preventDefault()
      this.doSubmit()
    }
  }

  handleSearchBox = (event) => {
    event.preventDefault()
    this.setState({ hideSearchBox: !this.state.hideSearchBox })
    this.searchboxTimeout =setTimeout(() => {
      ReactDOM.findDOMNode(this.refs.search).focus()
    }, 500)
  }

  isMenuOpen = (state) => {
    return state.isOpen
  }

  isRightMenuOpen = (state) => {
    return state.isOpen
  }

  render () {
    const { dispatch, auth, _T } = this.props

    const Translate = require('react-translate-component')

    let AuthLink
    if (!auth.token) {
      AuthLink = (
        <Link to="/login" className="item" onClick={this.closeMenu}>
          <Translate content="header.login" />
        </Link>
      )
    } else {
      AuthLink = (
        <Link to="/logout" className="item" onClick={this.closeMenu}>
          <Translate content="header.logout" />
        </Link>
      )
    }

    let ChangePasswordLink
    if (auth.token) {
      ChangePasswordLink = (
        <Link to="/password" className="item" onClick={this.closeMenu}>
          <Translate content="header.password" />
        </Link>
      )
    }

    let ManageLink
    if (auth.token) {
      ManageLink = (
        <Link to="/manage" className="item" onClick={this.closeMenu}>
          <Translate content="header.manage" />
        </Link>
      )
    }

    // 頂端搜尋框：白底深字（對比足夠）＋放大鏡按鈕（type=submit），Enter 與按鈕都送出表單
    const SearchBox = (
      <form
        className="item header-search"
        role="search"
        action="/search"
        method="get"
        onFocus={this.handleFormFocus}
        onBlur={this.handleFormBlur}
        onSubmit={this.handleSearchSubmit}>
        <div className="ui input header-search-input">
          <input
            type="search"
            name="q"
            ref="search"
            aria-label={_T('search.label')}
            placeholder={_T('search_input.placeholder')}
            maxLength={100}
            autoComplete="off"
            onChange={this.handleChange}
            value={this.state.userInput}
          />
          <button
            type="submit"
            className="header-search-button"
            aria-label={_T('search.submit')}>
            <i className="search icon" aria-hidden="true"></i>
          </button>
        </div>
      </form>
    )

    const searchBoxClasses = classNames(
      'right',
      'fluid',
      'menu',
      'searchbox-switch',
      { 'show': !this.state.hideSearchBox },
      { 'hide': this.state.hideSearchBox }
    )

    const siteTitleClasses = classNames(
      'item',
      'inverted',
      'header',
      'searchbox-switch',
      { 'show': this.state.hideSearchBox },
      { 'hide': !this.state.hideSearchBox }
    )

    return (
      <header
        className="ui orange top inverted pointing menu grid fixed top">
        <div className="right menu">
          <RightSidebar isOpen={this.state.isRightOpen} isMenuOpen={this.isRightMenuOpen}>
            <NearbyList ref="nearby" closeMenu={this.closeRightMenu} />
          </RightSidebar>
        </div>
        <div className="computer only row">
          <div className="left menu">
            <Link to="/home" className="item">
              <Translate content="header.home" onClick={this.closeMenu} />
            </Link>
            <Link to="/nearby" className="item">
              <Translate content="header.nearby" onClick={this.closeMenu} />
            </Link>
            <Link to="/w/cal" className="item">
              <Translate content="header.wall" onClick={this.closeMenu} />
            </Link>
            <Link to="/post" className="item">
              <Translate content="header.post" onClick={this.closeMenu} />
            </Link>
            {ChangePasswordLink}
            {ManageLink}
          </div>
          <div className="right menu has-right-sidebar">
            {AuthLink}
            <LocaleSwitcher dispatch={dispatch} />
            <div className="searchbox-desktop">
              {SearchBox}
            </div>
          </div>
        </div>
        <div className="tablet mobile only row">
          <div className="left menu">
            <Sidebar isOpen={this.state.isOpen} isMenuOpen={this.isMenuOpen}>
              <Link to="/home" className="link item">
                <Translate content="header.home" onClick={this.closeMenu} />
              </Link>
              <Link to="/w/cal" className="link item" onClick={this.closeMenu}>
                <Translate content="header.calendar" />
              </Link>
              <Link to="/search" className="link item" onClick={this.closeMenu}>
                <Translate content="header.search_page" />
              </Link>
              <Link to="/post" className="link item" onClick={this.closeMenu}>
                <Translate content="header.post" />
              </Link>
              {ChangePasswordLink}
              {ManageLink}
              {AuthLink}
            </Sidebar>
          </div>
          <div className="right menu has-right-sidebar">
            <a
              onClick={this.handleSearchBox}
              className={siteTitleClasses}>
              <Translate content="title.site" />
            </a>
            <div className={searchBoxClasses}>
              {SearchBox}
            </div>
          </div>
        </div>
      </header>
    )
  }
}

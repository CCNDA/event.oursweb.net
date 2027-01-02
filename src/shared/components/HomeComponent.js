import React, { Component, PropTypes } from 'react'
import { a11yText } from 'shared/utils/a11y-text'
import { Link } from 'react-router'
import { isEmpty, at } from 'lodash'
import { toShortDateWithYear } from 'shared/utils/date-utils'
import { PostPropArray } from 'shared/utils/forms'
import { originLocaleName } from 'shared/utils/locale-utils'
import { tongwenAutoStr } from 'shared/utils/tongwen'
import CpropList from './CpropList'

const SR_ONLY = {
  position: 'absolute', width: 1, height: 1, margin: -1, padding: 0,
  overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0
}

export default class HomeComponent extends Component {

  static propTypes = {
    post: PropTypes.object.isRequired,
    defaultLocale: PropTypes.string.isRequired
  }

  static contextTypes = {
    translator: PropTypes.object
  }

  constructor (props) {
    super(props)
  }

  renderNews = (posts) => {
    if (!isEmpty(posts)) {
      return posts.map(function (post) {
        return this.renderItem(post)
      }.bind(this))
    } else {
      return <div></div>
    }
  }

  renderItem (post) {
    const Translate = require('react-translate-component')
    const { defaultLocale } = this.props

    const eventDate = (post.startDate === post.endDate)
    ? toShortDateWithYear(post.endDate)
    : toShortDateWithYear(post.startDate) + ' - ' + toShortDateWithYear(post.endDate)

    return (
      <div key={post.id} className="ui orange icon message">
        <div className="content">
          <h2 className="news-item-title">
            <Link to={`/w/${post.id}`}>
              <span className="ui orange">
                [{at(PostPropArray(originLocaleName(defaultLocale)), post.prop)}]
              </span>
              <span> </span>
              {post.ocname && post.ocname !== '0' ? tongwenAutoStr(post.ocname, defaultLocale)
                : <Translate content="news.unnamed" />}
            </Link>
          </h2>
          <div className="header">
            <div className="ui teal horizontal label">{eventDate}</div>
            {tongwenAutoStr(post.title, defaultLocale)}
          </div>
        </div>
      </div>
    )
  }

  render () {
    const Translate = require('react-translate-component')
    const { posts } = this.props.post
    const loading = this.props.post.isFetching

    return (
      <main className="ui has-header two column grid container">
        {/* 首頁 h1：搜尋引擎與螢幕報讀用，畫面上不顯示（版面照舊；Asana 1221670809534644） */}
        <h1 style={SR_ONLY}>活動訊息佈告：基督教活動訊息、行事曆與地圖</h1>
        <div className="sixteen wide tablet twelve wide computer column">
          <div className="ui grid center aligned container">
            <div className="tablet computer only row">
              <Link to="/w/cal" className="ui orange huge button">
                <Translate content="home.browse" />
              </Link>
            </div>
            <div className="mobile only row">
              <Link to="/w/today" aria-label={a11yText(this.context, 'header.overview')}>
                <div className="image logo-oursevents-mobile"></div>
              </Link>
            </div>
            <div className="mobile only row">
              <Link className="ui orange large button left floated" to="/w/today">
                <i className="heart icon"></i>
                <Translate content="header.overview" />
              </Link>
              <Link className="ui orange large button right floated" to="/nearby">
                <i className="location arrow icon"></i>
                <Translate content="header.nearby" />
              </Link>
            </div>
          </div>
          { this.renderNews(posts) }
          {loading && isEmpty(posts) && (
            <div className="ui segment basic">
              <div className="ui active inverted dimmer">
                <div className="ui indeterminate text loader">
                  <Translate content="wall.loading" />
                </div>
              </div>
            </div>
          )}
          {!loading && isEmpty(posts) && (
            <div>
              <div className="ui hidden divider"></div>
              <div className="ui segment basic center aligned">
                <Translate content="post.nodata" />
              </div>
            </div>
          )}
          <div className="ui basic segment center">
            <a
              href="http://www.ccnda.org"
              target="_blank"
              rel="noopener noreferrer"
              aria-label={a11yText(this.context, 'a11y.ccnda_link')}>
              <div className="image logo border"></div>
            </a>
          </div>
        </div>
        <div className="four wide computer sixteen wide tablet column">
          <div className="ui grid center aligned">
            <div className="tablet computer only row">
              <div className="ui center">
                <Link to="/post" aria-label={a11yText(this.context, 'header.post')}>
                  <div className="image logo-oursevents"></div>
                </Link>
                <CpropList
                  className="ui relaxed list"
                  defaultLocale={this.props.defaultLocale} />
              </div>
            </div>
          </div>
        </div>
      </main>
    )
  }
}

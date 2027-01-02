import React, { Component, PropTypes } from 'react'
import { a11yText } from 'shared/utils/a11y-text'
import GMap from 'shared/components/addon/maps/gmap'
import { isEmpty } from 'lodash'
import moment from 'moment'
import { getFileExt, checkImageFile, attachmentLabel } from 'shared/utils/file-utils'
import classNames from 'classnames'
import { PostPropArray } from 'shared/utils/forms'
import { at } from 'lodash'
import { Link } from 'react-router'
import { originLocaleName, fixLocaleName } from 'shared/utils/locale-utils'
import { renderLinkified } from 'shared/utils/linkify-utils'
import ADContent from './ADContent'
import EventFacts from './EventFactsComponent'
import Carousel from 'nuka-carousel'
import { Lightbox } from 'shared/components/addon/lightbox'
import { registerUrl } from 'shared/utils/og-utils'
import { safeHttpHref } from 'shared/utils/url-text'
import LineShareButton from './LineShareButton'
import {
  toMoment,
  isBetween,
  isPastDay,
  toShortDate,
  toYear
} from 'shared/utils/date-utils'
import {
  ShareButtons,
  generateShareIcon
} from 'react-share'

let swal
if (process.env.BROWSER) {
  swal = require('sweetalert')
}

export default class Post extends Component {

  static propTypes = {
    auth: PropTypes.object.isRequired,
    post: PropTypes.object.isRequired,
    moreList: PropTypes.object.isRequired,
    map: PropTypes.object.isRequired,
    remove: PropTypes.func.isRequired,
    _T: PropTypes.func.isRequired,
    defaultLocale: PropTypes.string.isRequired,
    shareInfo: PropTypes.object.isRequired
  }

  static contextTypes = {
    history: PropTypes.object.isRequired,
    translator: PropTypes.object
  }

  constructor (props) {
    super(props)

    this.releaseTimeout = undefined
  }

  componentWillUnmount () {
    if (this.op) {
      clearTimeout(this.releaseTimeout)
    }
  }

  removeTags (html) {
    const pattern = /(<([^>]+)>)/ig;
    return html.replace(pattern , '')
  }

  parseContent (content) {
    const ent = require('ent')
    if (content) {
      return (
        content.replace(/^\"|\"$/g, '').split('\n').map((t, i) => {
          if (t === '') return <br key={i} />
          const text = ent.decode(this.removeTags(t))
          const reg = registerUrl(text)
          if (reg) {
            // A2：【報名】那一行改成按鈕（網址原樣帶，開新分頁）
            return (
              <p key={i} className="register-link">
                <a className="ui orange button" href={reg}
                  target="_blank" rel="noopener noreferrer">
                  <i className="edit icon" />報名
                </a>
              </p>
            )
          }
          return <p key={i}>{renderLinkified(text, 'p' + i + '-')}</p>
        })
      )
    }
  }

  deletePost = () => {
    const { post, remove, _T } = this.props
    const { detail } = post
    const { transitionTo, createLocation } = this.context.history
    swal({
      title: _T('post.detail.delete.title'),
      text: _T('post.detail.delete.text'),
      type: 'warning',
      showCancelButton: true,
      confirmButtonText: _T('post.detail.delete.confirm'),
      cancelButtonText: _T('post.detail.delete.cancel'),
      closeOnConfirm: false,
      showLoaderOnConfirm: true
    }, () => {
      Promise.all([
        remove(detail.id)
      ]).then((res) => {
        if (res[0].type === 'REMOVE_POST_COMPLETED') {
          swal({
            title: _T('post.detail.delete.ok.title'),
            text: _T('post.detail.delete.ok.text'),
            type: 'success',
            confirmButtonText: _T('post.detail.delete.ok.confirm'),
            closeOnConfirm: true
          }, () => {
            transitionTo(createLocation('/w'))
          })
        } else {
          swal(_T('post.detail.delete.err.title')
            , _T('post.detail.delete.err.text'),
            'error')
        }
      })
    })
  }

  handleImgClick (src, event) {
    if (event && event.preventDefault) event.preventDefault()
    Lightbox.show(
      <img src={src} />
    )
  }

  renderDetailProp (detail) {
    return (
      <span>
        {at(PostPropArray(originLocaleName(this.props.defaultLocale)), detail.prop)}
      </span>
    )
  }

  renderRegisterInfo (detail) {
    // 只放行 http／https；javascript: 這類不畫按鈕
    const registerHref = safeHttpHref(detail.url)
    if (!registerHref) return <div></div>

    const Translate = require('react-translate-component')
    const open = toMoment(detail.openDate)
    const close = toMoment(detail.closeDate)
    const now = moment()

    if (now.isBetween(open, close)) {
      return (
        <div className="register-info">
          <div className="ui hidden divider"></div>
          <a className="ui fluid large orange button"
            href={registerHref} target="_blank" rel="noopener noreferrer">
            <Translate content="post.detail.open" />
          </a>
        </div>
      )
    } else if (now.isAfter(close)) {
      return (
        <div className="register-info">
          <div className="ui hidden divider"></div>
          <div className="ui secondary center aligned segment">
            <Translate content="post.detail.close" />
          </div>
        </div>
      )
    }
  }

  renderImageAttachments () {
    const { detail } = this.props.post
    const files = typeof detail.file !== 'undefined'
      ? JSON.parse(detail.file)
      : []

    const imgs = []
    files && files.map(function (file) {
      if (checkImageFile(file)) {
        imgs.push(file)
      }
    })
    if (!isEmpty(imgs)) {
      // 無障礙（Asana 1221811362088162）：圖片要有 alt、連結要能用鍵盤開；
      // 只有一張圖時 nuka-carousel 不會包 <li>，<ul> 底下直接放 <a> 不合法，所以一張圖不走輪播
      const slides = imgs.map(function (link, i) {
        const src = '/uploads/' + link
        return (
          <a
            key={i}
            className="carousel"
            href={src}
            onClick={this.handleImgClick.bind(this, src)}>
            <img src={src} alt={a11yText(this.context, 'a11y.event_image', { n: i + 1 })} />
          </a>
        )
      }.bind(this))
      if (slides.length === 1) {
        return (
          <div className="ui basic segment single-image">
            {slides[0]}
          </div>
        )
      }
      return (
        <div className="ui basic segment">
          <Carousel cellAlign="center" slideWidth="100%">
            {slides}
          </Carousel>
        </div>
      )
    }

    return (
      <div />
    )
  }

  renderMoreList () {
    const { titleList, isFetching } = this.props.moreList
    if (isFetching) {
      return (
        <div className="ui fluid detail card">
          <div className="ui segment basic has-header">
            <div className="ui active inverted dimmer">
              <div className="ui large loader"></div>
            </div>
          </div>
        </div>
      )
    } else {
      return (
        <div className="ui fluid detail card">
          <div className="ui relaxed divided animated list content">
            { !isEmpty(titleList) && titleList.map(function (item, i) {
              return (
                <div className="item title-clamp" key={item.id}>
                  <Link to={`/w/${item.id}`}>
                    <div className="ui orange horizontal label">
                      { toShortDate(item.startDate) }
                    </div>
                    { item.title }
                  </Link>
                </div>
              )})
            }
          </div>
        </div>
      )
    }
  }

  render () {
    const Translate = require('react-translate-component')
    const { defaultLocale } = this.props

    if (!isEmpty(this.props.post.errors)) {
      // 找不到活動（網址打錯、從來沒有這則、已刪除或下架都一樣，不分開講）：
      // 照通用 404 頁（pages/NotFound）的版面給三個出口；HTTP 404＋noindex 由 appView／seo 處理。
      // API 一時故障（detailStatus 不是 404，appView 回 503）不能說「找不到」，改說暫時讀不到。
      const notFound = this.props.post.detailStatus === 404
      return (
        <main className="ui stackable page grid">
          <div className="sixteen wide column">
            <div className="ui segment">
              <h1>{ notFound ? '找不到這則佈告' : '暫時無法讀取這則佈告' }</h1>
              <p>{ notFound
                ? '可能已刪除、已過期，或網址打錯了。'
                : '系統暫時忙碌或連線中斷，請稍後重新整理。' }</p>
              <div className="ui list">
                <Link className="item" to="/">回首頁</Link>
                <Link className="item" to="/w/cal">看活動月曆</Link>
                <Link className="item" to="/search">搜尋活動</Link>
              </div>
            </div>
          </div>
        </main>
      )
    } else {
      const directionMode = true
      const {
        FacebookShareButton,
        GooglePlusShareButton,
        LinkedinShareButton,
        TwitterShareButton,
        PinterestShareButton,
        VKShareButton
      } = ShareButtons
      const FacebookIcon = generateShareIcon('facebook')
      const TwitterIcon = generateShareIcon('twitter')
      const LinkedinIcon = generateShareIcon('linkedin')
      const { shareInfo } = this.props
      const shareIconSize = 32

      const { detail } = this.props.post
      const { content } = detail
      const files = typeof detail.file !== 'undefined'
        ? JSON.parse(detail.file)
        : []

      const detailClass = classNames('content', { hide: !detail.id })

      const finalContent = this.parseContent(content)

      const eventDate = (detail.startDate === detail.endDate)
      ? toShortDate(detail.endDate)
      : toShortDate(detail.startDate) + ' - ' + toShortDate(detail.endDate)

      let eventEndYear =
        toYear(detail.endDate) > toYear(new Date())
        ? toYear(detail.endDate)
        : null

      const eventStartYear =
        toYear(detail.startDate) < toYear(new Date())
        ? toYear(detail.startDate)
        : null

      if (eventStartYear && toYear(detail.endDate) === toYear(new Date())) {
        eventEndYear = <Translate content="post.detail.this_year" />
      }

      const mainClasses = classNames(
        'ui',
        'two',
        'column',
        'post',
        'detail',
        'stackable',
        'has-header',
        'grid',
        'container'
      )

      return (
        <div>
          <div id="lightbox-container" />
          <main
            className={mainClasses}>
            <div className="column">
              <div className="row">
                <div className="ui fluid detail card">
                  {this.props.post.isFetching && !detail.id &&
                  <div className="ui segment basic has-header">
                    <div className="ui active inverted dimmer">
                      <div className="ui large loader"></div>
                    </div>
                  </div>
                  }
                  <div className={detailClass}>
                    <div className="ui left floated">
                    {eventDate && (
                        <span className="ui large orange ribbon label">
                          {eventDate}
                        </span>
                      )}
                    </div>
                    <div className="ui large right floated">
                      {eventStartYear && (
                        <span className="ui top right attached label label">
                          {eventStartYear}
                          { eventEndYear
                            && <Translate content="post.detail.start" /> }
                        </span>
                      )}
                      {eventEndYear && (
                        <div>
                          <span className="ui teal label">
                            <Translate content="post.detail.end" /> {eventEndYear}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="ui hidden divider" />
                    <h1 className="title">
                      {detail.title}
                    </h1>
                    { this.renderImageAttachments() }
                    {detail.id && <EventFacts post={detail} />}
                    <div className="description">
                      {finalContent}
                      { files && !isEmpty(files)
                        &&
                        <h3 className="ui horizontal divider header attachments-title">
                          <Translate content="post.detail.attachments" />
                        </h3> }
                      <ul className="fileList">
                      {
                        files && !isEmpty(files)
                        && files.map((file, i) => {
                          return (
                            <li
                              key={i}>
                              <div
                                className="ui teal label"
                                data-filetype={getFileExt(file)}>
                                <a
                                  className="ui teal button"
                                  target="_blank"
                                  href={'/uploads/' + file}>
                                  <div >
                                    <div className="fileName">
                                      { attachmentLabel(file, i, (key, opts) => a11yText(this.context, key, opts)) }
                                    </div>
                                </div>
                                </a>
                              </div>
                            </li>
                          )
                        })
                      }
                      </ul>
                    </div>
                    <div className="ui buttons left floated">
                      <FacebookShareButton {...shareInfo}>
                        <FacebookIcon size={shareIconSize} round />
                        <span className="sr-only">{a11yText(this.context, 'a11y.share_facebook')}</span>
                      </FacebookShareButton>
                      <LinkedinShareButton {...shareInfo}>
                        <LinkedinIcon size={shareIconSize} round />
                        <span className="sr-only">{a11yText(this.context, 'a11y.share_linkedin')}</span>
                      </LinkedinShareButton> |
                      <TwitterShareButton {...shareInfo}>
                        <TwitterIcon size={shareIconSize} round />
                        <span className="sr-only">{a11yText(this.context, 'a11y.share_twitter')}</span>
                      </TwitterShareButton>
                      <LineShareButton url={shareInfo.url} size={shareIconSize} />
                    </div>
                    <div className="taglist right aligned">
                      <span
                        className="ui large tag label category">
                        {this.renderDetailProp(detail)}
                      </span>
                    </div>
                  </div>
                  {!isEmpty(detail.uid)
                    && this.props.auth.user.id === detail.uid &&
                  <div className="extra content">
                    <div className="ui two buttons">
                      <Link
                        className="ui basic green button"
                        to={`/post/${detail.id}/edit`}>
                        <Translate content="post.detail.edit" />
                      </Link>
                      <a
                        className="ui basic red button"
                        onClick={this.deletePost}>
                        <Translate content="post.detail.delete.confirm" />
                      </a>
                    </div>
                  </div>
                  }
                </div>
              </div>
              <div className="row">
                {this.renderRegisterInfo(detail)}
              </div>
            </div>
            <div className="map column">
              {(detail.cid > 0) && (
              <div className="og row">
                <Link
                  className="ui orange fluid large top attached button"
                  to={`/c/${detail.cid}`}>
                  {detail.ocname}
                </Link>
              </div>
              )}
              <div className="row">
                { (detail.lat && detail.lat) &&
                <GMap
                  ref="gmap"
                  {...this.props.map}
                  directionMode={directionMode}
                  defaultLocale={this.props.defaultLocale}
                />
                }
                {this.renderMoreList()}
              </div>
              <div className="row">
                <ADContent />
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
            </div>
          </main>
        </div>
      )
    }
  }
}

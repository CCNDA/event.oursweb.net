import React, { Component, PropTypes } from 'react'
import PostDetail from './PostDetailComponent'
import { bindActionCreators } from 'redux'
import { connect } from 'react-redux'
import * as AuthActions from '../actions/AuthActions'
import * as PostActions from '../actions/PostActions'
import * as MapActions from '../actions/MapActions'
import Helmet from 'react-helmet'
import { tongwenAuto } from 'shared/utils/tongwen'
import { ogImages, ogDescription } from 'shared/utils/og-utils'
import connectI18n from 'shared/components/addon/connect-i18n'
import counterpart from 'counterpart'

class PostDetailHandler extends Component {

  static propTypes = {
    dispatch: PropTypes.func.isRequired,
    _T: PropTypes.func.isRequired,
    params: PropTypes.object.isRequired,
    post: PropTypes.object.isRequired,
    auth: PropTypes.object.isRequired,
    location: PropTypes.object.isRequired,
    defaultLocale: PropTypes.string.isRequired
  }

  static contextTypes = {
    store: PropTypes.object.isRequired
  }

  constructor (props) {
    super(props)

    this.releaseTimeout = undefined
  }

  componentWillMount () {
    const { dispatch } = this.props
    const { store: { resolver } } = this.context

    this.authActions = bindActionCreators(AuthActions, dispatch)
    this.postActions = bindActionCreators(PostActions, dispatch)
    this.mapActions = bindActionCreators(MapActions, dispatch)

    resolver.resolve(this.postActions.prepare)
    resolver.resolve(this.mapActions.reload)
    resolver.resolve(this.authActions.showUser, this.props.auth.token)

    const { id } = this.props.params
    if (id) {
      resolver.resolve(this.postActions.loadPostDetail, id)
    }
  }

  componentWillReceiveProps (nextProps) {
    const { id } = nextProps.params
    if (id !== this.props.params.id) {
      const { dispatch } = nextProps
      this.releaseTimeout = setTimeout(() => {
        dispatch(PostActions.loadPostDetail(id))
      }, 0)
    }
  }

  componentDidUpdate () {
    if (counterpart.getLocale() !== 'zh-hant-tw') {
      tongwenAuto(document, this.props.defaultLocale)
    }
  }

  componentWillUnmount () {
    if (this.op) {
      clearTimeout(this.releaseTimeout)
    }
  }

  render () {
    const { dispatch, _T } = this.props
    const { getState } = this.context.store
    const { detail, detailStatus } = getState().post
    const protocol = 'https'
    const host = process.env.BROWSER
      ? window.location.host
      : this.context.store.host
    const title = detail.title
    const defaultTitle = _T('title.site')
    // A1（小薇 12/22 工單）：分享卡用這則的海報（第一張在最前面），沒圖才用 logo；
    // 補 og:description、twitter:card（原本 logo 永遠排第一，FB／LINE 預覽每則都是 logo）
    const meta = ogImages(detail.file, `${protocol}://${host}`)
      .map((src) => ({ 'property': 'og:image', 'content': src }))
    const desc = ogDescription(detail.content)
    if (desc) {
      meta.push({ 'property': 'og:description', 'content': desc })
      meta.push({ 'name': 'twitter:description', 'content': desc })
    }
    meta.push({ 'name': 'twitter:card', 'content': 'summary_large_image' })
    meta.push({ 'property': 'og:type', 'content': 'article' })
    meta.push({ 'property': 'article:publisher', 'content': 'https://www.facebook.com/CCNDA/' })

    // 沒載到活動時不出「undefined | …」（Asana 1221744679261300）：找不到 → 「找不到這則活動｜活動訊息佈告」（小薇 12/24 回讀：跟活動頁、404 頁同格式），其他（讀取中、讀取失敗）→ 站名
    // B5（小薇 12/23 工單 R-vera-1223-01）：標題一律「活動名稱｜活動訊息佈告」，不再接場地名；og:title 不帶後綴（seo.js pageSeo 的 ogTitle）
    // 純空白標題當成沒有標題（跟 seo.js 的 ogTitle 一樣先 trim 再判斷；小雙 12/24 審查備註）
    const trimmedTitle = String(title || '').trim()
    let pageTitle
    if (trimmedTitle) {
      pageTitle = `${trimmedTitle}｜${_T('title.site_short')}`
    } else {
      pageTitle = detailStatus === 404 ? `${_T('title.post_notfound')}｜${_T('title.site_short')}` : defaultTitle
    }

    const shareInfo = {
      title: pageTitle,
      url: `${protocol}://${host}${this.props.location.pathname}`
    }

    return (
      <div>
        <Helmet
          title={pageTitle} meta={meta} />
        <PostDetail
          {...bindActionCreators(PostActions, dispatch)}
          shareInfo={shareInfo}
          {...this.props} />
      </div>
    )
  }
}

export default connect(state => ({
  auth: state.auth,
  post: state.post,
  moreList: state.cprop,
  map: state.map
}))(connectI18n()(PostDetailHandler))

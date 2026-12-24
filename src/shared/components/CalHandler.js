import React, { Component, PropTypes } from 'react'
import Cal from './CalComponent'
import { bindActionCreators } from 'redux'
import { connect } from 'react-redux'
import * as PostActions from '../actions/PostActions'
import { updateTitle } from '../actions/LocaleActions'
import Helmet from 'react-helmet'
import moment from 'moment'
import queryString from 'query-string'
import connectI18n from 'shared/components/addon/connect-i18n'
import { SR_ONLY, pageOgMeta } from 'shared/utils/page-head'

class CalHandler extends Component {

  static propTypes = {
    dispatch: PropTypes.func.isRequired,
    location: PropTypes.object.isRequired,
    post: PropTypes.object.isRequired,
    _T: PropTypes.func.isRequired
  }

  static contextTypes = {
    store: PropTypes.object.isRequired
  }

  constructor (props) {
    super(props)

    this.state = { day: null }
  }

  componentWillMount () {
    const { dispatch, location } = this.props
    const { store: { resolver, query } } = this.context

    if (query) {
      this.setState({ day: query.day })
    }

    dispatch(updateTitle('title.cal'))
    this.postActions = bindActionCreators(PostActions, dispatch)

    let date
    if (query && query.day) {
      const { day } = query
      date = moment(day).startOf('day').valueOf()
      resolver.resolve(
        this.postActions.countPostsWithCal,
        moment(day).year(), moment(day).month() + 1)
    } else {
      date = moment(new Date()).startOf('day').valueOf()
      if (this.props.post.day) {
        const { day } = this.props.post
        date = moment(day).startOf('day').valueOf()
        resolver.resolve(
          this.postActions.countPostsWithCal,
          moment(day).year(), moment(day).month() + 1)
      } else {
        resolver.resolve(this.postActions.countPostsWithCal)
      }
    }
    resolver.resolve(this.postActions.fetchList, 0, 20, date, null)
  }

  render () {
    const { dispatch, _T } = this.props
    const title = _T('title.cal')
    const defaultTitle = _T('title.site')
    // B4：這頁唯一的 H1＋分享預覽的圖與描述
    const host = process.env.BROWSER ? window.location.host : this.context.store.host
    return (
      <div>
        <Helmet title={`${title} | ${defaultTitle}`} meta={pageOgMeta(host, _T('page_head.cal_desc'))} />
        <h1 style={SR_ONLY}>{_T('page_head.cal_h1')}</h1>
        <Cal
          {...bindActionCreators(PostActions, dispatch)}
          {...this.props}
          day={this.state.day} />
      </div>
    )
  }
}

export default connect(state => ({
  post: state.post
}))(connectI18n()(CalHandler))

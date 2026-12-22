import React, { Component, PropTypes } from 'react'
import WallCprop from './WallCpropComponent'
import { bindActionCreators } from 'redux'
import { connect } from 'react-redux'
import * as AuthActions from '../actions/AuthActions'
import * as PostActions from '../actions/PostActions'
import { updateTitle } from '../actions/LocaleActions'
import Helmet from 'react-helmet'
import { PROP_KEYS } from 'shared/utils/event-facts'
import connectI18n from 'shared/components/addon/connect-i18n'

class WallCpropHandler extends Component {

  static propTypes = {
    dispatch: PropTypes.func.isRequired,
    _T: PropTypes.func.isRequired,
    params: PropTypes.object.isRequired,
    post: PropTypes.object.isRequired,
    auth: PropTypes.object.isRequired,
    defaultLocale: PropTypes.string.isRequired
  }

  static contextTypes = {
    store: PropTypes.object.isRequired
  }

  constructor (props) {
    super(props)
  }

  componentWillMount () {
    const { dispatch } = this.props
    const { store: { resolver } } = this.context

    this.postActions = bindActionCreators(PostActions, dispatch)
    this.authActions = bindActionCreators(AuthActions, dispatch)
    resolver.resolve(this.authActions.showUser, this.props.auth.token)
    const { cprop } = this.props.params

    dispatch(updateTitle(this.getCardProp(cprop)))
    resolver.resolve(this.postActions.cpropList, cprop, 0, 20)
  }

  // 分類名用這次請求的 translator（_T），跟標題其他部分同一個語系（原本用全域 counterpart 的 PostPropArray，
  // 伺服器端沒有 Accept-Language 時落到 en，爬蟲看到 Mission、Ceremony）
  getCardProp = (index) => {
    const key = PROP_KEYS[Number(index)]
    return key ? this.props._T('form.post.prop.' + key) : ''
  }

  loadFunc = () => {
    const { dispatch, params, post } = this.props
    const { cprop } = params
    dispatch(PostActions.cpropList(cprop, post.offset, post.limit))
  }

  render () {
    const { _T, params } = this.props
    const { cprop } = params
    const defaultTitle = _T('title.site')
    const title = cprop > 0
      ? this.getCardProp(cprop)
      : _T('title.wall')

    return (
      <div>
        <Helmet title={`${title} | ${defaultTitle}`} />
        <WallCprop
          {...this.props}
          loadFunc={this.loadFunc} />
      </div>
    )
  }
}

export default connect(state => ({
  auth: state.auth,
  post: state.cprop
}))(connectI18n()(WallCpropHandler))

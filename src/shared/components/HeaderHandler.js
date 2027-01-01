import React, { Component, PropTypes } from 'react'
import Header from './HeaderComponent'
import { bindActionCreators } from 'redux'
import { connect } from 'react-redux'
import * as AuthActions from 'shared/actions/AuthActions'
import * as SearchActions from 'shared/actions/SearchActions'
import connectI18n from 'shared/components/addon/connect-i18n'

class HeaderHandler extends Component {

  static propTypes = {
    dispatch: PropTypes.func.isRequired
  }

  constructor (props) {
    super(props)
  }

  render () {
    const { dispatch } = this.props
    return (
      <Header
        {...bindActionCreators(AuthActions, dispatch)}
        {...bindActionCreators(SearchActions, dispatch)}
        {...this.props}
      />
    )
  }
}

export default connect(state => ({
  auth: state.auth,
  search: state.search
}))(connectI18n()(HeaderHandler))

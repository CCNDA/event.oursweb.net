import React, { Component, PropTypes } from 'react'
import Permissions from './PermissionsComponent'
import { bindActionCreators } from 'redux'
import { connect } from 'react-redux'
import * as AdminActions from 'client/admin/actions/AdminActions'
import * as AuthActions from 'client/admin/actions/AuthActions'
import { BLOCK_ADMIN_FAILED } from 'client/admin/constants/ActionTypes'
import { includes } from 'lodash'

let swal
if (process.env.BROWSER) {
  swal = require('sweetalert')
}

class PermissionsHandler extends Component {

  static propTypes = {
    dispatch: PropTypes.func.isRequired,
    collect: PropTypes.object.isRequired,
    auth: PropTypes.object.isRequired
  }

  constructor (props) {
    super(props)

    this.state = { page: { selected: 0 } }
  }

  componentWillMount () {
    const { dispatch } = this.props
    dispatch(AdminActions.fetchList({ offset: 0, limit: 8, status: 0 }))
  }

  handlePageClick (page) {
    const { dispatch, collect } = this.props
    const c = page.selected * collect.limit
    this.setState({ page: page })

    return dispatch(AdminActions.fetchList({
      offset: c,
      limit: collect.limit,
      status: 0,
      keyword: collect.keyword
    }))
  }

  blockAdmins (checked) {
    const { dispatch } = this.props
    const form = {
      blocked: checked,
      type: 'blocked'
    }

    const token = AuthActions.getToken()
    return dispatch(AuthActions.showUser(token)).then(() => {
      const { user } = this.props.auth
      if (includes(checked, user.id)) {
        this.alert('Oops...', '不應該停用自己。', 'error')
        return Promise.reject('Oops')
      } else {
        // 2026-12-12：原本不管成功失敗都只重載清單，失敗時畫面沒有任何提示；
        // 失敗就跳出後台回的原因（例如「不能停用或刪除自己」），成功才重載清單
        return dispatch(AdminActions.blockAdmins(form)).then(result => {
          if (!result || result.type !== BLOCK_ADMIN_FAILED) {
            return this.handlePageClick(this.state.page)
          }
          this.alert('停用失敗', result.errors, 'error')
          return Promise.reject(result.errors)
        })
      }
    })
  }

  // 跳出提示（包一層，測試時可以換掉；伺服器端算畫面時沒有 swal）
  alert (...args) {
    return swal(...args)
  }

  render () {
    const { dispatch } = this.props
    return (
      <Permissions
        {...bindActionCreators(AdminActions, dispatch)}
        handlePageClick={::this.handlePageClick}
        action={::this.blockAdmins}
        menuIndex={3}
        {...this.props}
      />
    )
  }
}

export default connect(state => ({
  auth: state.auth,
  collect: state.admin
}))(PermissionsHandler)

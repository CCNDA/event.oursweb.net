import React, { Component, PropTypes } from 'react'
import Disabled from './DisabledComponent'
import { bindActionCreators } from 'redux'
import { connect } from 'react-redux'
import * as AdminActions from 'client/admin/actions/AdminActions'
import * as AuthActions from 'client/admin/actions/AuthActions'
import { BLOCK_ADMIN_FAILED, DELETE_ADMIN_FAILED } from 'client/admin/constants/ActionTypes'
import { isEmpty, includes, uniq } from 'lodash'

let swal
if (process.env.BROWSER) {
  swal = require('sweetalert')
}

class DisabledHandler extends Component {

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
    dispatch(AdminActions.fetchList({ offset: 0, limit: 8, status: 1 }))
  }

  handlePageClick (page) {
    const { dispatch, collect } = this.props
    const c = page.selected * collect.limit
    this.setState({ page: page })

    return dispatch(AdminActions.fetchList({
      offset: c,
      limit: collect.limit,
      status: 1,
      keyword: collect.keyword
    }))
  }

  asyncDeportAction (arr) {
    return dispatch => {
      const list = []
      if (!isEmpty(arr)) {
        arr.forEach(id => list.push(dispatch(AdminActions.deport(id))))
      }
      return Promise.all(list)
    }
  }

  deleteAdmins (checked) {
    const { dispatch } = this.props
    const token = AuthActions.getToken()
    return dispatch(AuthActions.showUser(token)).then(() => {
      const { user } = this.props.auth
      if (includes(checked, user.id)) {
        this.alert('Oops...', '不應該封鎖自己。', 'error')
        return Promise.reject('Oops')
      } else {
        if (!isEmpty(checked)) {
          return new Promise((resolve, reject) => {
            this.alert({
              title: '您確定嗎？',
              text: '這會永久封鎖管理者（無法再新增）',
              type: 'warning',
              showCancelButton: true,
              confirmButtonColor: '#DD6B55',
              confirmButtonText: '確定封鎖',
              cancelButtonText: '取消',
              closeOnConfirm: false,
              showLoaderOnConfirm: true
            }, function() {
              return dispatch(this.asyncDeportAction(checked)).then(results => {
                // 2026-12-12：每一筆的結果都要看；原本失敗也顯示「封鎖作業完成」
                const failed = (results || []).filter(r => r && r.type === DELETE_ADMIN_FAILED)
                if (failed.length === 0) {
                  this.alert('刪除', '封鎖作業完成', 'success')
                  resolve(this.handlePageClick(this.state.page))
                  return
                }
                const message = uniq(failed.map(r => r.errors)).join('；')
                const done = checked.length - failed.length
                this.alert('封鎖失敗',
                  done > 0 ? `${done} 位已封鎖，${failed.length} 位失敗：${message}` : message,
                  'error')
                // 可能有部分成功，清單還是重載；但這次操作算失敗
                this.handlePageClick(this.state.page)
                reject(message)
              }).catch((err) => {
                this.alert('Oops...', AdminActions.errorMessageOf(err), 'error')
                reject(err)
              })
            }.bind(this))
          })
        } else {
          return Promise.resolve()
        }
      }
    })
  }

  blockAdmins (checked) {
    const { dispatch } = this.props
    const form = {
      blocked: checked,
      type: 'unblocked'
    }

    // 2026-12-12：失敗要跳出後台回的原因，成功才重載清單（原本不管結果都重載、沒有提示）
    return dispatch(AdminActions.blockAdmins(form)).then(result => {
      if (!result || result.type !== BLOCK_ADMIN_FAILED) {
        return this.handlePageClick(this.state.page)
      }
      this.alert('恢復失敗', result.errors, 'error')
      return Promise.reject(result.errors)
    })
  }

  // 跳出提示（包一層，測試時可以換掉；伺服器端算畫面時沒有 swal）
  alert (...args) {
    return swal(...args)
  }

  render () {
    const { dispatch } = this.props
    return (
      <Disabled
        {...bindActionCreators(AdminActions, dispatch)}
        handlePageClick={::this.handlePageClick}
        action={::this.blockAdmins}
        deleteAction={::this.deleteAdmins}
        menuIndex={3}
        {...this.props}
      />
    )
  }
}

export default connect(state => ({
  auth: state.auth,
  collect: state.admin
}))(DisabledHandler)

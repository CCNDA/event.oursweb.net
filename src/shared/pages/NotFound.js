import React, { Component, PropTypes } from 'react'
import { Link } from 'react-router'
import Helmet from 'react-helmet'
import connectI18n from 'shared/components/addon/connect-i18n'

// B3（小薇 12/23 工單 R-vera-1223-01）：沒定義的網址由 appView 回 HTTP 404＋noindex（原本 200 軟 404）；
// 頁面保留站內導覽（外框 App 的選單照常）＋回首頁、找活動的連結
// 標題走 connectI18n 的 _T（每個請求自己的 translator），不要用全域 counterpart：伺服器端會沿用上一個請求的語系
class NotFound extends Component {
  static propTypes = {
    _T: PropTypes.func.isRequired
  }

  render () {
    const { _T } = this.props
    return (
      <main className="ui stackable page grid">
        <Helmet title={`${_T('title.page_notfound')}｜${_T('title.site_short')}`} />
        <div className="sixteen wide column">
          <div className="ui segment">
            <h1>找不到這個頁面</h1>
            <p>網址可能打錯了，或是這個頁面已經不在了。</p>
            <div className="ui list">
              <Link className="item" to="/">回到首頁看最新活動</Link>
              <Link className="item" to="/search">搜尋活動</Link>
              <Link className="item" to="/w/cal">用行事曆找活動</Link>
            </div>
          </div>
        </div>
      </main>
    )
  }
}

export default connectI18n()(NotFound)

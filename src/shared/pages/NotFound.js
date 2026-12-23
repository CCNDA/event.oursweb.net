import React, { Component } from 'react'
import { Link } from 'react-router'
import Helmet from 'react-helmet'

// B3（小薇 12/23 工單 R-vera-1223-01）：沒定義的網址由 appView 回 HTTP 404＋noindex（原本 200 軟 404）；
// 頁面保留站內導覽（外框 App 的選單照常）＋回首頁、找活動的連結
export default class NotFound extends Component {

  render () {
    return (
      <main className="ui stackable page grid">
        <Helmet title="找不到這個頁面｜活動訊息佈告" />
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

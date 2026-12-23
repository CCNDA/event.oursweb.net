// 活動頁「重點摘要」：時間／地點／對象／費用／報名，伺服器端就輸出成純文字（AI 摘要與搜尋引擎最常引用這種固定格式）
// 解析規則在 shared/utils/event-facts.js（跟 JSON-LD 共用）；讀不到的項目不顯示
import React, { Component, PropTypes } from 'react'
import { eventFacts, isHttpUrl } from 'shared/utils/event-facts'

export default class EventFacts extends Component {
  static propTypes = {
    post: PropTypes.object.isRequired
  }

  render () {
    const facts = eventFacts(this.props.post)
    if (!facts || !facts.rows.length) return null
    return (
      <section className="event-facts" aria-label="重點摘要">
        <h2 className="event-facts-title">重點摘要</h2>
        <dl>
          {facts.rows.map((r) => (
            <div className="event-facts-row" key={r[0]}>
              <dt>{r[0]}</dt>
              <dd>
                {isHttpUrl(r[1])
                  ? <a href={r[1]} target="_blank" rel="nofollow noopener noreferrer">{r[1]}</a>
                  : r[1]}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    )
  }
}

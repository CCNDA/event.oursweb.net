import React, { PropTypes } from 'react'
import { lineShareUrl } from 'shared/utils/og-utils'

// A3：LINE 分享鈕，跟旁邊 FB／Twitter 一樣是 32px 圓形；圖示自己畫（不載 LINE 外部 script）
// 伺服器就畫得出來，網址是 LINE 官方分享網址
export default function LineShareButton ({ url, size = 32 }) {
  if (!url) return <span />
  return (
    <a
      className="line-share"
      href={lineShareUrl(url)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="分享到 LINE"
      title="分享到 LINE">
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r="32" fill="#06C755" />
        <path
          fill="#fff"
          d="M32 15c-10.5 0-19 6.8-19 15.3 0 7.6 6.8 13.9 15.9 15.1.6.1 1.5.4 1.7 1 .2.5.1 1.3.1 1.8l-.3 1.6c-.1.5-.4 1.9 1.7 1 2.1-.9 11.2-6.6 15.3-11.3 2.8-3.1 4.6-6.3 4.6-9.2C51 21.8 42.5 15 32 15z" />
        <path
          fill="#06C755"
          d="M24.6 34.6h-3.8v-7.3a.8.8 0 0 0-1.6 0v8.1c0 .4.4.8.8.8h4.6a.8.8 0 0 0 0-1.6zm3.3-8.1a.8.8 0 0 0-.8.8v8.1a.8.8 0 0 0 1.6 0v-8.1a.8.8 0 0 0-.8-.8zm10.1 0a.8.8 0 0 0-.8.8v5l-4.2-5.5a.8.8 0 0 0-1.4.5v8.1a.8.8 0 0 0 1.6 0v-5.1l4.2 5.6c.1.2.4.3.6.3h.3c.3-.1.5-.4.5-.7v-8.1a.8.8 0 0 0-.8-.8zm7.3 1.6a.8.8 0 0 0 0-1.6h-4.6a.8.8 0 0 0-.8.8v8.1c0 .4.4.8.8.8h4.6a.8.8 0 0 0 0-1.6h-3.8v-1.6h3.8a.8.8 0 0 0 0-1.6h-3.8v-1.6h3.8z" />
      </svg>
    </a>
  )
}

LineShareButton.propTypes = {
  url: PropTypes.string,
  size: PropTypes.number
}

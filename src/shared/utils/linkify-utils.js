// 活動內文自動連結（取代 react-linkify 直接輸出）
// 問題：linkify-it 把網址後面緊接的全形標點、中文一起吃進連結，
//   例「https://example.org/apply（招生資訊）」整串變成連結 → 點下去 404。
// 做法：仍用 linkify-it 找網址（保留 email、ccnda.org 這種無 scheme 網域），
//   再把每個比對結果截在「第一個非 ASCII 網址安全字元」，
//   並去掉結尾不成對的 ) ] 與結尾的 . , ; : ! ? ' " 這類句讀。
// 輸出一律走 React.createElement，文字與 href 由 React 跳脫；只放行 http/https/ftp/mailto。
import React from 'react'
import LinkifyIt from 'linkify-it'
import tlds from 'tlds'

const linkify = new LinkifyIt()
linkify.tlds(tlds)

// RFC 3986 unreserved + reserved + %（ASCII 網址安全字元）
const URL_SAFE = /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]$/
const TRAILING_PUNCT = /[.,;:!?'"*]$/
const SAFE_HREF = /^(https?:\/\/|ftp:\/\/|mailto:)/i

function count (s, ch) {
  return s.split(ch).length - 1
}

// 把 linkify-it 抓到的字串修成「真正的網址部分」
export function trimUrlText (raw) {
  let end = 0
  while (end < raw.length && URL_SAFE.test(raw[end])) end++
  let t = raw.slice(0, end)
  for (;;) {
    if (TRAILING_PUNCT.test(t)) {
      t = t.slice(0, -1)
    } else if (t.slice(-1) === ')' && count(t, ')') > count(t, '(')) {
      t = t.slice(0, -1)
    } else if (t.slice(-1) === ']' && count(t, ']') > count(t, '[')) {
      t = t.slice(0, -1)
    } else {
      break
    }
  }
  return t
}

function hrefFor (schema, text) {
  if (schema === '') return 'http://' + text
  if (schema === 'mailto:' && !/^mailto:/i.test(text)) return 'mailto:' + text
  if (schema === '//') return 'http:' + text
  return text
}

// 截完之後整串仍要是 linkify-it 認得的完整網址，才算數
function stillLink (t) {
  if (!t) return null
  const m = linkify.match(t)
  if (!m || m.length !== 1 || m[0].index !== 0 || m[0].lastIndex !== t.length) return null
  return m[0]
}

// 回傳片段陣列：{ type: 'text', text } 或 { type: 'link', text, href }
export function linkifySegments (input) {
  const text = (input === null || input === undefined) ? '' : String(input)
  const out = []
  let buf = ''
  let pos = 0
  while (pos < text.length) {
    const rest = text.slice(pos)
    const ms = linkify.match(rest)
    if (!ms) break
    const m = ms[0]
    const t = trimUrlText(m.raw)
    const ok = stillLink(t)
    const href = ok ? hrefFor(ok.schema, t) : null
    if (ok && SAFE_HREF.test(href)) {
      buf += rest.slice(0, m.index)
      if (buf) out.push({ type: 'text', text: buf })
      buf = ''
      out.push({ type: 'link', text: t, href })
      pos += m.index + t.length
    } else {
      // 不是可放行的連結：原樣當文字
      buf += rest.slice(0, m.lastIndex)
      pos += m.lastIndex
    }
  }
  buf += text.slice(pos)
  if (buf) out.push({ type: 'text', text: buf })
  return out
}

// 給 JSX 用：回傳 React 子節點陣列（字串 + <a>）
export function renderLinkified (input, keyPrefix = 'l') {
  return linkifySegments(input).map((seg, i) => {
    if (seg.type === 'text') return seg.text
    return React.createElement('a', {
      key: keyPrefix + i,
      href: seg.href,
      target: '_blank',
      rel: 'noopener noreferrer'
    }, seg.text)
  })
}

// 活動頁分享卡與報名按鈕用的小工具（小薇 12/22 工單 A1～A3，熊叔叔 12/22 按「照做」）
// 純函式、不碰 DOM：伺服器算 <meta>、瀏覽器畫按鈕都用這一份，tests/notice-test.js 直接測。

const IMAGE_RE = /\.(jpe?g|png|gif|webp)$/i
const ENTITIES = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }

// 上傳檔路徑每一段各自編碼（檔名可能有空白、中文、# ?；跟 seo.js 的 JSON-LD 同一種寫法）
export function uploadUrl (base, file) {
  return `${base}/uploads/` + String(file).split('/').map(encodeURIComponent).join('/')
}

// files 可以是陣列或 JSON 字串；壞掉的一律當沒有檔案
export function fileList (file) {
  if (Array.isArray(file)) return file.filter((f) => typeof f === 'string')
  if (typeof file !== 'string' || file === '') return []
  try {
    const list = JSON.parse(file)
    return Array.isArray(list) ? list.filter((f) => typeof f === 'string') : []
  } catch (e) {
    return []
  }
}

// A1：分享卡圖片＝該則的圖（第一張在最前面）；一張圖都沒有才用網站 logo
// （原本 logo 永遠排第一個，FB／LINE 只取第一張 → 每則都是 logo）
export function ogImages (file, base) {
  const imgs = fileList(file).filter((f) => IMAGE_RE.test(f)).map((f) => uploadUrl(base, f))
  return imgs.length ? imgs : [`${base}/images/oursevents@2x.png`]
}

// A1：分享卡描述＝說明的前 max 個字；去 HTML、去【時間】【地點】這種欄位標籤，空白收成一格
export function ogDescription (content, max = 80) {
  if (typeof content !== 'string') return ''
  const text = content
    .replace(/^"|"$/g, '')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m])
    .replace(/【[^【】]{1,10}】/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = Array.from(text)
  return chars.length > max ? chars.slice(0, max).join('') + '…' : text
}

// A2：一行裡有【報名】（字中間可以有半形／全形空白），後面接 http(s) 網址 → 回那個網址；沒有回 null
// 網址取到空白或全形標點為止，結尾的句號、括號不算
const REGISTER_RE = /【[\s　]*報[\s　]*名[\s　]*】.*?(https?:\/\/[^\s　<>"'，。、；（）「」『』《》【】]+)/i
export function registerUrl (line) {
  if (typeof line !== 'string') return null
  const m = REGISTER_RE.exec(line)
  if (!m) return null
  const url = m[1].replace(/[.,;:!?)\]]+$/, '')
  return /^https?:\/\/[^/\s]+/i.test(url) ? url : null
}

// A3：LINE 分享（官方網址；不用 react-line-social，那個只在瀏覽器載入外部 script、伺服器畫不出來）
export function lineShareUrl (url) {
  return 'https://social-plugins.line.me/lineit/share?url=' + encodeURIComponent(url)
}

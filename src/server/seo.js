// 搜尋引擎／AI 摘要用的頁面資訊（Asana 1221670809534644，2026-12）
// 只放純函式：appView.js 算 canonical、description、活動 JSON-LD；/sitemap.xml 產網站地圖。
import hashids from 'src/shared/utils/hashids-plus'

// 主站網址：canonical 與 sitemap 一律用這個（events.zh.church 的 robots.txt 也指向這裡的 sitemap）
export const SITE_BASE = 'https://event.oursweb.net'

export const SITE_DESCRIPTION = '活動訊息佈告服務，提供最新基督教相關活動訊息，包含福音佈道、信徒聚會、研經學習、宣教差傳等十種分類，並可透過地圖、行事曆等方式瀏覽。'

// 公開、會列進 sitemap 的固定頁（/w/cprop/1～10 是十種分類）
export const STATIC_PATHS = ['/', '/w/today', '/w/cal', '/w/cprop']
  .concat(Array.from(Array(10)).map((e, i) => `/w/cprop/${i + 1}`))

const ENTITIES = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }

// 內文 → 純文字摘要：去標籤、常見實體還原、空白收成一格；超過 max 個字（以字元算，不切半個字）加「…」
export function summary (content, max = 120) {
  if (typeof content !== 'string') return ''
  const text = content
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m])
    .replace(/\s+/g, ' ')
    .trim()
  const chars = Array.from(text)
  return chars.length > max ? chars.slice(0, max).join('') + '…' : text
}

// 網址只留路徑（去掉查詢字串、結尾斜線），接在主站後面
export function canonicalUrl (pathname) {
  let p = typeof pathname === 'string' && pathname.charAt(0) === '/' ? pathname : '/'
  p = p.split('?')[0].split('#')[0]
  if (p.length > 1) p = p.replace(/\/+$/, '')
  return SITE_BASE + p
}

// 資料庫的數字 id → 活動頁路徑（Postgres 的 BIGINT 會是字串 "123"，一律轉數字再編）
export function postPath (id) {
  return '/w/' + hashids.encode(Number(id))
}

// 解日期：Date、ISO（Postgres／API）、"2026-12-24 11:00:00.000 +00:00"（SQLite）都收
function parseDate (v) {
  if (!v) return null
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v
  const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d(?::\d\d(?:\.\d+)?)?) ?(Z|[+-]\d\d:?\d\d)?$/.exec(String(v).trim())
  const d = new Date(m ? `${m[1]}T${m[2]}${m[3] || 'Z'}` : v)
  return isNaN(d.getTime()) ? null : d
}

function isoDate (v) {
  const d = parseDate(v)
  return d ? d.toISOString() : null
}

// 活動頁只顯示日期（沒有時間），資料庫存的是台北午夜 → JSON-LD 給台北的日期（2026-12-20），不給 UTC 時刻
function taipeiDate (v) {
  const d = parseDate(v)
  return d ? new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10) : null
}

function isImage (name) {
  return /\.(jpe?g|png|gif|webp)$/i.test(name || '')
}

function parseFiles (file) {
  if (!file) return []
  try {
    const list = JSON.parse(file)
    return Array.isArray(list) ? list.filter((f) => typeof f === 'string') : []
  } catch (e) {
    return []
  }
}

function clean (obj) {
  Object.keys(obj).forEach((k) => {
    if (obj[k] === null || obj[k] === undefined || obj[k] === '') delete obj[k]
  })
  return obj
}

// 活動頁的 schema.org Event。必要欄位（name、startDate）缺就回 null，不輸出半套
// post 是 /api/v1/posts/:hid 回的樣子：id 已經是編過的 hid 字串、發布者名稱是攤平的 'user.name'
export function eventJsonLd (post) {
  if (!post || !post.id || !post.title) return null
  const startDate = taipeiDate(post.startDate)
  if (!startDate) return null
  const url = canonicalUrl('/w/' + post.id)

  const images = parseFiles(post.file).filter(isImage).map((f) => `${SITE_BASE}/uploads/${f}`)
  if (!images.length) images.push(`${SITE_BASE}/images/oursevents@2x.png`)

  const hasGeo = typeof post.lat === 'number' && typeof post.lng === 'number' &&
    isFinite(post.lat) && isFinite(post.lng)
  const address = clean({
    '@type': 'PostalAddress',
    streetAddress: post.address,
    addressLocality: post.city,
    postalCode: post.zipcode,
    addressCountry: post.country
  })
  let location = null
  let mode = null
  if (post.place || post.address) {
    location = clean({
      '@type': 'Place',
      name: post.place || post.address,
      address: Object.keys(address).length > 1 ? address : null,
      geo: hasGeo ? { '@type': 'GeoCoordinates', latitude: post.lat, longitude: post.lng } : null
    })
    mode = 'https://schema.org/OfflineEventAttendanceMode'
  } else if (post.url && /^https?:\/\//i.test(post.url)) {
    // 沒有實體地點、有活動連結 → 當線上活動
    location = { '@type': 'VirtualLocation', url: post.url }
    mode = 'https://schema.org/OnlineEventAttendanceMode'
  }

  const organizerName = post.ocname || post['user.usersInfo.ocname'] || post['user.name'] ||
    (post.user && post.user.name)
  return clean({
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: post.title,
    startDate,
    endDate: taipeiDate(post.endDate),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: mode,
    location,
    image: images,
    description: summary(post.content, 300) || null,
    organizer: organizerName ? { '@type': 'Organization', name: organizerName } : null,
    url
  })
}

// 放進 <script type="application/ld+json">：擋掉 </script> 與 JS 不收的行分隔字元
export function jsonLdString (obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

function xmlEscape (s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

// posts：[{ id, updated_at }]（公開活動，新的在前）
export function sitemapXml (posts) {
  const urls = STATIC_PATHS.map((p) => ({ loc: canonicalUrl(p) }))
  ;(posts || []).forEach((p) => {
    const lastmod = isoDate(p.updated_at || p.updatedAt)
    urls.push({ loc: canonicalUrl(postPath(p.id)), lastmod: lastmod && lastmod.slice(0, 10) })
  })
  const body = urls.slice(0, 50000).map((u) =>
    `  <url><loc>${xmlEscape(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`
  ).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`
}

// 依網址與已載入的 store 狀態算出這一頁的 head 資訊（appView.js 用）
export function pageSeo (pathname, state) {
  const out = { canonical: canonicalUrl(pathname), description: SITE_DESCRIPTION, jsonLd: null }
  const detail = state && state.post && state.post.detail
  const m = /^\/w\/([^/]+)\/?$/.exec(pathname || '')
  // 只在活動頁、而且 store 裡的活動就是網址這一則時用（/w/cal 等固定頁、找不到的活動照全站預設）
  if (m && detail && detail.id && String(detail.id) === m[1]) {
    out.canonical = canonicalUrl('/w/' + m[1])
    out.description = summary(detail.content) || SITE_DESCRIPTION
    const ld = eventJsonLd(detail)
    out.jsonLd = ld ? jsonLdString(ld) : null
  }
  return out
}

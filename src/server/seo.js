// 搜尋引擎／AI 摘要用的頁面資訊（Asana 1221670809534644、1221697768357836，2026-12）
// 只放純函式：appView.js 算 canonical、description、JSON-LD、標題；/sitemap.xml、/llms.txt 的內容。
import hashids from 'src/shared/utils/hashids-plus'
import { eventFacts, taipeiDate, parseDate, PROP_KEYS } from 'src/shared/utils/event-facts'
import zhHant from 'src/shared/i18n/zh-hant-tw'

// 主站網址：canonical 與 sitemap 一律用這個（events.zh.church 的 robots.txt 也指向這裡的 sitemap）
export const SITE_BASE = 'https://event.oursweb.net'
export const SITE_NAME = '活動訊息佈告 OursEvents'

export const SITE_DESCRIPTION = '活動訊息佈告服務，提供最新基督教相關活動訊息，包含福音佈道、信徒聚會、研經學習、宣教差傳等十種分類，並可透過地圖、行事曆等方式瀏覽。'

export const ORG = {
  name: '中華基督教網路發展協會',
  alternateName: ['CCNDA', 'Chinese Christian Network Development Association'],
  url: 'https://www.ccnda.org/'
}

export { PROP_KEYS }

// 分類中文名（伺服器端直接讀中文語系檔，不經 counterpart：沒有 Accept-Language 的爬蟲也拿到中文）
export function propName (prop) {
  const key = PROP_KEYS[Number(prop)]
  return key ? zhHant.form.post.prop[key] : null
}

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

function safeChar (code, orig) {
  if (!(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) return orig
  try {
    return String.fromCodePoint(code)
  } catch (e) {
    return orig
  }
}

// react-helmet 1.x 的 title 會把中文編成 &#x6D3B; 這種數字實體 → 還原成原字（樣板再用 autoescape 跳脫一次）
// 一次掃完：&#x26;lt; 還原成字面「&lt;」，不會再被解成 <（小雙 12/22）
const NAMED = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"' }
export function decodeEntities (s) {
  if (typeof s !== 'string') return ''
  return s.replace(/&(#x[0-9a-f]+|#\d+|nbsp|amp|lt|gt|quot);/gi, (m, k) => {
    if (k.charAt(0) === '#') {
      return k.charAt(1).toLowerCase() === 'x' ? safeChar(parseInt(k.slice(2), 16), m) : safeChar(parseInt(k.slice(1), 10), m)
    }
    const v = NAMED[k.toLowerCase()]
    return v === undefined ? m : v
  })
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

function isoDate (v) {
  const d = parseDate(v)
  return d ? d.toISOString() : null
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

// 名錄教會編號 cid → 正整數字串（Postgres BIGINT 會是字串 "829244"）；0、負數、不是數字 → null
// 正式站有 cid ≤ 0 的舊資料（12/23 開發副本 3 則）
function churchId (cid) {
  if (typeof cid !== 'number' && typeof cid !== 'string') return null
  const s = String(cid).trim()
  return /^[1-9]\d{0,17}$/.test(s) ? s : null
}

function clean (obj) {
  Object.keys(obj).forEach((k) => {
    if (obj[k] === null || obj[k] === undefined || obj[k] === '') delete obj[k]
  })
  return obj
}

// B1（小薇 12/23 工單 R-vera-1223-01）：addressCountry 用 ISO 3166-1 兩碼；對照表沒有的國名照原字（schema.org 也收國名）
const COUNTRY_CODE = {
  台灣: 'TW', 臺灣: 'TW', 中華民國: 'TW', Taiwan: 'TW',
  香港: 'HK', 澳門: 'MO', 中國: 'CN', 中國大陸: 'CN', 馬來西亞: 'MY', 新加坡: 'SG',
  美國: 'US', 加拿大: 'CA', 澳洲: 'AU', 紐西蘭: 'NZ', 日本: 'JP', 韓國: 'KR',
  英國: 'GB', 印尼: 'ID', 菲律賓: 'PH', 泰國: 'TH', 越南: 'VN'
}
export function countryCode (country) {
  if (typeof country !== 'string') return null
  const c = country.trim()
  if (!c) return null
  // 只認對照表自己的鍵：「toString」「constructor」這種原型上的名字不能拿到函式（小雙 12/24）
  if (Object.prototype.hasOwnProperty.call(COUNTRY_CODE, c)) return COUNTRY_CODE[c]
  return /^[A-Za-z]{2}$/.test(c) ? c.toUpperCase() : c
}

// B1：主辦單位對外名稱去掉分區後綴（名錄 ocname 有「台灣國際基督教會|松山區」這種）；去完是空的就照原字
export function organizerDisplayName (name) {
  if (typeof name !== 'string') return name
  const n = name.trim()
  const cut = n.replace(/\s*[|｜].*$/, '').trim()
  return cut || n
}

// 經緯度是不是在台灣（只用來補 addressCountry）
// 拆三個小框：一個大框會把福州、泉州、莆田也算進來（小雙 12/26 審 PR #39）
//   本島＋澎湖＋蘭嶼綠島／金門／馬祖
export function inTaiwan (lat, lng) {
  return (lat >= 21.8 && lat <= 25.65 && lng >= 119.2 && lng <= 122.1) ||
    (lat >= 24.37 && lat <= 24.54 && lng >= 118.20 && lng <= 118.48) ||
    (lat >= 25.94 && lat <= 26.40 && lng >= 119.90 && lng <= 120.55)
}

// 地點文字看起來就是地址才拿來當 streetAddress（小雙 12/26 審 PR #39：拿掉無界 .*）
// - 路街門牌：路／街／大道後面緊接（段）（巷）（弄）門牌號；「路加廳 3 號教室」不算
// - 縣市＋行政區：縣市後 1～3 字接區／鄉／鎮／市；
//   社區、園區、校區、展區、服務區、門市、夜市、市民、市場、市集不算
const STREET_NO_RE = /(?:路|街|大道)(?:[一二三四五六七八九十\d]+段)?(?:\s*\d+\s*巷)?(?:\s*\d+\s*弄)?\s*\d+(?:-\d+|之\d+)?\s*號/
const ADMIN_RE = /[\u4e00-\u9fff][縣市][\u4e00-\u9fff]{1,3}?(?<![社園校展務門夜])(?:區|鄉|鎮|市)(?![民場集])/
export function looksLikeAddress (s) {
  return typeof s === 'string' && (STREET_NO_RE.test(s) || ADMIN_RE.test(s))
}

// 地址字串欄位：純空白當作沒有（小雙 12/26 小建議）
function trimmed (v) {
  return typeof v === 'string' ? v.trim() : v
}

// 時間點 → 台北時間 "2026-12-24T00:00+08:00"；讀不出來 → null
export function taipeiIso (v) {
  const d = parseDate(v)
  return d ? new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 16) + '+08:00' : null
}

// 活動頁的 schema.org Event。必要欄位（name、startDate）缺就回 null，不輸出半套
// post 是 /api/v1/posts/:hid 回的樣子：id 已經是編過的 hid 字串、發布者名稱是攤平的 'user.name'
// 時間：資料庫只有日期（台北午夜）；內文「時間：」讀得準（單日、UTC+8 地區）才給 "2026-12-27T19:30+08:00"，否則只給日期
// offers：「費用：」讀得準才給（免費 → price 0；單一金額＋看得出幣別 → 那個價錢）
//   availability／validFrom（Search Console 12/24 非重大問題，Asana 1221714058031752）：
//   validFrom ＝ 報名開放日期 openDate（沒有才退回活動建立日 createdAt）；
//   availability ＝ 報名截止日期 closeDate 已過 → SoldOut，否則 InStock（資料庫沒有名額／額滿欄位）
// now：只給測試用，平常是現在
export function eventJsonLd (post, now) {
  if (!post || !post.id || !post.title) return null
  const facts = eventFacts(post)
  const startYmd = facts && facts.startYmd
  if (!startYmd) return null
  const url = canonicalUrl('/w/' + post.id)

  let startDate = startYmd
  let endDate = facts.endYmd
  if (facts.clock) {
    startDate = `${startYmd}T${facts.clock.start}+08:00`
    // 只解出開始時刻 → 結束給當天 23:59（同日裸日期會被當成 00:00，比開始還早；小雙 12/22）
    // （Search Console 12/24「endDate 欄位未填」）
    endDate = `${startYmd}T${facts.clock.end || '23:59'}+08:00`
  } else if (!endDate) {
    endDate = `${startYmd}T23:59+08:00`
  }

  const images = parseFiles(post.file).filter(isImage).map((f) => `${SITE_BASE}/uploads/` + f.split('/').map(encodeURIComponent).join('/'))   // 檔名可能有空白、中文、# ?（小布 12/19）
  if (!images.length) images.push(`${SITE_BASE}/images/oursevents@2x.png`)

  const hasGeo = typeof post.lat === 'number' && typeof post.lng === 'number' &&
    isFinite(post.lat) && isFinite(post.lng)
  let address = clean({
    '@type': 'PostalAddress',
    streetAddress: trimmed(post.address),
    addressLocality: trimmed(post.city),
    postalCode: trimmed(post.zipcode),
    addressCountry: countryCode(post.country)
  })
  // 資料庫一個地址欄位都沒有（正式站常見：只有場地名＋經緯度）→ 用看得出來的補，不編資料
  // （Google 活動複合式結果 location.address 必填；Asana 1221697768357836 12/24 留言）
  if (Object.keys(address).length === 1) {
    address = clean({
      '@type': 'PostalAddress',
      streetAddress: looksLikeAddress(post.place) ? post.place.trim() : null,
      addressCountry: hasGeo && inTaiwan(post.lat, post.lng) ? 'TW' : null
    })
  }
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
  // location 是 Google 活動複合式結果的必填欄位：地點、連結都沒有就整段不出
  // （12/22 Search Console「location 欄位未填」嚴重問題），免得被判無效項目
  if (!location) return null

  let offers = null
  if (facts.fee && facts.offerCurrency) {
    const reg = facts.rows.filter((r) => r[0] === '報名')[0]
    offers = {
      '@type': 'Offer',
      price: String(facts.fee.free ? 0 : facts.fee.price),   // B1：照工單寫成字串 "0"、"2300"（schema.org Number／Text 都收）
      priceCurrency: facts.offerCurrency,
      url: reg ? reg[1] : url
    }
    const validFrom = taipeiIso(post.openDate) || taipeiIso(post.createdAt)
    if (validFrom) offers.validFrom = validFrom
    const close = parseDate(post.closeDate)
    // availability 照「這次請求當下」的時間算：活動頁若被 Cloudflare（或任何 CDN）快取，
    // 這個值會停在快取當時，不會在截止後自己變 SoldOut（小布 12/24 審 PR #32）
    const at = parseDate(now) || new Date()
    offers.availability = close && close.getTime() < at.getTime()
      ? 'https://schema.org/SoldOut'
      : 'https://schema.org/InStock'
  }

  // 主辦單位：ocname → 發布者會員資料的 ocname → 發布者名稱；純空白的跳過（小雙 12/24：不出空的 Organization）
  const organizerRaw = [post.ocname, post['user.usersInfo.ocname'], post['user.name'], post.user && post.user.name]
    .filter((v) => typeof v === 'string' && v.trim())[0] || null
  const organizerName = organizerRaw ? organizerDisplayName(organizerRaw) : null
  // organizer.url：主辦單位是這則自己的 ocname、而且有名錄 cid → 本站的教會頁 /c/:cid
  // （Search Console 12/22「url 欄位未填（位於 organizer）」1,356 項；Asana 1221744679968056）
  // 會員資料的 'user.usersInfo.cid' 經 hashids.encodeJson 會被編成 hid，不能直接放網址，所以只用 post.cid
  const cid = organizerRaw && organizerRaw === post.ocname ? churchId(post.cid) : null
  return clean({
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: post.title,
    startDate,
    endDate,
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: mode,
    location,
    image: images,
    description: summary(post.content, 300) || null,
    offers,
    organizer: organizerName
      ? clean({ '@type': 'Organization', name: organizerName, url: cid ? canonicalUrl('/c/' + cid) : null })
      : null,
    url
  })
}

// 全站：WebSite＋Organization（每頁都放）
export function siteJsonLd () {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': SITE_BASE + '/#website',
        url: SITE_BASE + '/',
        name: SITE_NAME,
        alternateName: '活動訊息佈告',
        description: SITE_DESCRIPTION,
        inLanguage: 'zh-Hant',
        publisher: { '@id': SITE_BASE + '/#organization' },
        // B4（小薇 12/23 工單）：站內搜尋；/search?q=… 會直接帶出結果（SearchHandler）
        potentialAction: {
          '@type': 'SearchAction',
          target: { '@type': 'EntryPoint', urlTemplate: SITE_BASE + '/search?q={search_term_string}' },
          'query-input': 'required name=search_term_string'
        }
      },
      {
        '@type': 'Organization',
        '@id': SITE_BASE + '/#organization',
        name: ORG.name,
        alternateName: ORG.alternateName,
        url: ORG.url,
        logo: SITE_BASE + '/images/oursevents@2x.png'
      }
    ]
  }
}

// 麵包屑：[[名稱, 路徑], …]，最後一項是這一頁
export function breadcrumbJsonLd (items) {
  if (!items || items.length < 2) return null
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it[0],
      item: canonicalUrl(it[1])
    }))
  }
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

// ---- sitemap：/sitemap.xml 是索引，底下 /sitemap-pages.xml（固定頁）＋ /sitemap-events-N.xml（每檔 SITEMAP_CHUNK 則）
// 12/21 實查單檔已 49,986 筆、差 14 筆到 5 萬上限；分檔後沒有上限問題
export const SITEMAP_CHUNK = 10000

function urlsetXml (urls) {
  const body = urls.map((u) =>
    `  <url><loc>${xmlEscape(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`
  ).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`
}

function postUrl (p) {
  const iso = isoDate(p.updated_at || p.updatedAt)
  return { loc: canonicalUrl(postPath(p.id)), lastmod: iso && iso.slice(0, 10) }
}

// posts：[{ id, updated_at }]（公開活動，照 id 由小到大：舊活動待在同一檔，分檔穩定）
// 回 { index, files: { 'sitemap-pages.xml': xml, 'sitemap-events-1.xml': xml, … } }
export function buildSitemaps (posts) {
  const files = {}
  const entries = []
  files['sitemap-pages.xml'] = urlsetXml(STATIC_PATHS.map((p) => ({ loc: canonicalUrl(p) })))
  entries.push({ loc: canonicalUrl('/sitemap-pages.xml') })
  const list = posts || []
  for (let i = 0, n = 1; i < list.length; i += SITEMAP_CHUNK, n++) {
    const urls = list.slice(i, i + SITEMAP_CHUNK).map(postUrl)
    const newest = urls.reduce((a, u) => (u.lastmod && (!a || u.lastmod > a) ? u.lastmod : a), null)
    const name = `sitemap-events-${n}.xml`
    files[name] = urlsetXml(urls)
    entries.push({ loc: canonicalUrl('/' + name), lastmod: newest })
  }
  const body = entries.map((e) =>
    `  <sitemap><loc>${xmlEscape(e.loc)}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ''}</sitemap>`
  ).join('\n')
  const index = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</sitemapindex>\n`
  return { index, files }
}

// 一行純文字：換行、行分隔字元收成空白（llms.txt 是 Markdown，換行會變成新的標題或清單）
function oneLine (s) {
  return s === null || s === undefined ? '' : String(s).replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
}

// ---- /llms.txt（https://llmstxt.org 的格式：Markdown 純文字）
// upcoming：近期公開活動 [{ id, title, startDate, endDate, place, city, prop }]（id 是資料庫數字 id）
export function llmsTxt (upcoming) {
  const out = []
  out.push(`# ${SITE_NAME}`, '', `> ${SITE_DESCRIPTION}`, '')
  out.push(`由${ORG.name}（CCNDA）維運。每則活動頁都有「重點摘要」（時間、地點、對象、費用、報名）與 schema.org Event 結構化資料。`, '')
  out.push('## 主要頁面', '')
  out.push(`- [首頁](${canonicalUrl('/')}): 最新活動`)
  out.push(`- [今日活動](${canonicalUrl('/w/today')}): 今天進行中的活動`)
  out.push(`- [行事曆](${canonicalUrl('/w/cal')}): 依日期瀏覽`)
  out.push(`- [分類](${canonicalUrl('/w/cprop')}): 十種活動分類`)
  out.push('', '## 分類', '')
  for (let i = 1; i <= 10; i++) out.push(`- [${propName(i)}](${canonicalUrl('/w/cprop/' + i)})`)
  const list = (upcoming || []).filter((p) => p && p.id && p.title)
  if (list.length) {
    out.push('', '## 近期活動', '')
    list.forEach((p) => {
      const s = taipeiDate(p.startDate)
      const e = taipeiDate(p.endDate)
      const when = s ? s.replace(/-/g, '/') + (e && e !== s ? '～' + e.replace(/-/g, '/') : '') : ''
      const where = [p.city, p.place].map(oneLine).filter(Boolean).join(' ')
      const title = oneLine(p.title).replace(/[\\[\]]/g, (c) => '\\' + c)
      out.push(`- [${title}](${canonicalUrl(postPath(p.id))}): ${[when, where, propName(p.prop)].filter(Boolean).join('・')}`)
    })
  }
  out.push('', '## 其他', '')
  out.push(`- [網站地圖](${canonicalUrl('/sitemap.xml')})`)
  out.push(`- [RSS](${canonicalUrl('/rss')})`)
  return out.join('\n') + '\n'
}

// 依網址與已載入的 store 狀態算出這一頁的 head 資訊（appView.js 用）
// opts.routeNotFound：appView 判斷這個網址落到 <Route path="*">（沒定義的路徑）
export function pageSeo (pathname, state, opts) {
  const out = {
    canonical: canonicalUrl(pathname),
    description: SITE_DESCRIPTION,
    jsonLd: null,
    siteLd: jsonLdString(siteJsonLd()),
    breadcrumbLd: null,
    ogTitle: null,    // 有值時樣板的 og:title 用它（B5：活動頁 og:title 只放活動名稱，不帶「｜站名」）
    status: null,     // 有值時 appView 用它當 HTTP 狀態（找不到活動 404、讀取失敗 503）
    robots: null      // 有值時樣板出 <meta name="robots">
  }
  // B3（小薇 12/23 工單）：沒定義的路徑 → 404＋noindex、不出 canonical（原本 200 軟 404，例 /e/、/sitemap_index.xml）
  if (opts && opts.routeNotFound) {
    out.canonical = null
    out.robots = 'noindex'
    out.status = 404
    return out
  }
  const detail = state && state.post && state.post.detail
  const detailStatus = state && state.post && state.post.detailStatus
  const m = /^\/w\/([^/]+)\/?$/.exec(pathname || '')
  const c = /^\/w\/cprop\/(\d+)\/?$/.exec(pathname || '')
  // B4（小布 12/24 審查建議）：站內搜尋結果頁（/search 有帶關鍵字）不收錄、連結照跟；/search 本身照舊
  const searchPattern = state && state.search && state.search.pattern
  if (/^\/search\/?$/.test(pathname || '') && typeof searchPattern === 'string' && searchPattern.trim()) {
    out.robots = 'noindex, follow'
  }
  if (c && propName(c[1]) && Number(c[1]) > 0) {
    out.breadcrumbLd = jsonLdString(breadcrumbJsonLd([['首頁', '/'], ['分類', '/w/cprop'], [propName(c[1]), '/w/cprop/' + Number(c[1])]]))
    return out
  }
  // 只在活動頁、而且 store 裡的活動就是網址這一則時用（/w/cal 等固定頁、找不到的活動照全站預設）
  if (m && detail && detail.id && String(detail.id) === m[1]) {
    out.canonical = canonicalUrl('/w/' + m[1])
    out.description = summary(detail.content) || SITE_DESCRIPTION
    out.ogTitle = String(detail.title || '').trim() || null
    const ld = eventJsonLd(detail)
    out.jsonLd = ld ? jsonLdString(ld) : null
    const crumbs = [['首頁', '/']]
    const pn = Number(detail.prop) > 0 ? propName(detail.prop) : null
    if (pn) crumbs.push([pn, '/w/cprop/' + Number(detail.prop)])
    crumbs.push([String(detail.title || '').trim() || '活動', '/w/' + m[1]])
    out.breadcrumbLd = jsonLdString(breadcrumbJsonLd(crumbs))
    return out
  }
  // 活動頁讀不到這則（Asana 1221744679261300：原本 200＋「undefined」標題＋canonical 指自己＝軟 404）
  // detailStatus 只有活動頁（PostDetailHandler 的 show）會設，/w/cal 等固定頁一直是 null
  if (m && typeof detailStatus === 'number' && detailStatus !== 200) {
    out.canonical = null
    // noindex 只給 404：503 是一時故障，別讓爬蟲在那時讀到 noindex（小雙 12/23 審 e3071a4）
    out.robots = detailStatus === 404 ? 'noindex' : null
    // 404：API 說沒有這則（含不是合法 hid 的網址）；其他（API 讀資料庫出錯 403、連不上）→ 503 請爬蟲晚點再來，不要因為一時故障被移出索引
    out.status = detailStatus === 404 ? 404 : 503
  }
  return out
}

// 舊介面（測試與相容用）：單一 urlset，最多 5 萬筆
export function sitemapXml (posts) {
  const urls = STATIC_PATHS.map((p) => ({ loc: canonicalUrl(p) }))
  ;(posts || []).forEach((p) => {
    const lastmod = isoDate(p.updated_at || p.updatedAt)
    urls.push({ loc: canonicalUrl(postPath(p.id)), lastmod: lastmod && lastmod.slice(0, 10) })
  })
  return urlsetXml(urls.slice(0, 50000))
}

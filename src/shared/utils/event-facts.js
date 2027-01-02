// 活動頁「重點摘要」與 JSON-LD 時間／費用用的解析（Asana 1221697768357836，2026-12 AIO SEO）
// 資料庫沒有「幾點」與「費用」的結構化資料（12/22 實查正式站 673 則：fee 全空、開始時間 672 則是台北午夜），
// 只能從內文「時間：」「費用：」這種有標籤的行讀；讀不準就不給（寧可少，不給錯的）。
// 伺服器（seo.js）與活動頁元件（EventFacts）共用，所以只用純 JS、不碰 DOM。

// 分類：prop 數字 → i18n 鍵（順序同 shared/utils/forms.js 的 PostPropArray）
export const PROP_KEYS = ['announcement', 'ceremony', 'mission', 'gospel', 'arts', 'ministry',
  'fellowship', 'society', 'community', 'family', 'bibleStudy']

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }

// 內文 HTML → 一行一行的純文字（<br>、</p>、</div>、</li> 當換行）
export function contentLines (content) {
  if (typeof content !== 'string') return []
  return content
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '\n')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (m, k) => ENTITIES[k])
    .split(/\r?\n/)
    .map((l) => l.replace(/[ \t\u3000]+/g, ' ').trim())
    .filter(Boolean)
}

// 標籤行：行首可以有幾個符號／emoji（•、▪️、⏰、【）＋可選的前綴詞（活動、課程…）＋標籤，
// 後面接「】或 ]（冒號可省）」或「冒號」。站上最常見的是「【時間】14:00–16:00」，括號後沒有冒號（小布 12/22 複測）
const LEAD = '^[^\\u4e00-\\u9fffA-Za-z0-9]{0,6}'
function labelRe (prefixes, label, lead) {
  return new RegExp((lead || LEAD) + '(?:' + prefixes + ')?' + label + '(?:[】\\]]\\s*[：:]?|\\s*[：:])\\s*(.*)$')
}
const RE = {
  time: labelRe('活動|聚會|課程|上課|場次|集合', '時間'),
  fee: labelRe('活動|課程|報名|參加', '費用'),
  audience: labelRe('活動|招生|報名|參加|適合|課程', '對象'),
  register: labelRe('網上|線上|網路|查詢及|詳情及', '報名'),
  // 講員（JSON-LD performer 用；GSC 12/25「performer 欄位未填」，Asana 1221706215057959）
  // 行首符號放寬到 12 個 UTF-16 單位：真資料有「👨🏻‍💼 講師：」（膚色＋ZWJ 組合 emoji 就占 7 個）
  speaker: labelRe('特別|特邀|邀請|專題|大會|培訓|分享', '(?:講員|講師|主講人|主講|講者|嘉賓|主領)', '^[^\u4e00-\u9fffA-Za-z0-9]{0,12}')
}
const URL_RE = /https?:\/\/[^\s<>"'，。；、（）)【】「」『』《》！!]+/

function cut (s, max) {
  const chars = Array.from(s)
  return chars.length > max ? chars.slice(0, max).join('') + '…' : s
}

function findLabeled (lines, re) {
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i])
    if (m && m[1].trim()) return m[1].trim()
  }
  return null
}

// 報名：要有網址才算（「截止報名：1月31日」那種不是報名方式）
function findRegisterUrl (lines) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!/報名/.test(line) || /截止報名|報名截止/.test(line)) continue
    if (!RE.register.test(line) && !/【報名】/.test(line)) continue
    const m = URL_RE.exec(line)
    if (m) return m[0]
  }
  return null
}

export function isHttpUrl (u) {
  return typeof u === 'string' && /^https?:\/\/[^\s]+$/i.test(u.trim())
}

// 這些國家／地區用 UTC+8，內文寫的「晚上 7:00」才能放心加 +08:00
const UTC8 = ['台灣', '臺灣', '香港', '澳門', '馬來西亞', '新加坡', '中國', '中國大陸']
// 免費活動的 offers 要配幣別（Google：price 要有 priceCurrency）；只用在 free，金額的幣別仍照 parseFee 的規則
const CURRENCY_BY_COUNTRY = {
  台灣: 'TWD', 臺灣: 'TWD', 香港: 'HKD', 澳門: 'MOP', 馬來西亞: 'MYR', 新加坡: 'SGD', 美國: 'USD',
  中國: 'CNY', 中國大陸: 'CNY', 加拿大: 'CAD', 澳洲: 'AUD', 紐西蘭: 'NZD', 日本: 'JPY', 韓國: 'KRW',
  英國: 'GBP', 印尼: 'IDR', 菲律賓: 'PHP', 泰國: 'THB', 越南: 'VND'
}

// 解日期：Date、ISO、SQLite 的 "2026-12-24 11:00:00.000 +00:00" 都收
export function parseDate (v) {
  if (!v) return null
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v
  const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d(?::\d\d(?:\.\d+)?)?) ?(Z|[+-]\d\d:?\d\d)?$/.exec(String(v).trim())
  const d = new Date(m ? `${m[1]}T${m[2]}${m[3] || 'Z'}` : v)
  return isNaN(d.getTime()) ? null : d
}

// 台北的日期 "2026-12-24"
export function taipeiDate (v) {
  const d = parseDate(v)
  return d ? new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10) : null
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六']
function showDate (ymd) {
  const d = new Date(ymd + 'T00:00:00Z')
  return ymd.replace(/-/g, '/') + '（' + WEEK[d.getUTCDay()] + '）'
}

// 「時間：」那行的幾點幾分 → { start: 'HH:MM', end: 'HH:MM' | null }；不確定就 null
// 不收：每週／每月這種週期、寫了別的時區（美東、EST…）、只有 am/pm 英文
const SKIP_TIME = /每週|每周|每月|每天|每日|逢週|逢周|美東|美西|美中|時區|\b(?:EST|EDT|CST|CDT|MST|MDT|PST|PDT|AKST|HST|GMT|UTC|BST|CET|CEST|AEST|AEDT|NZST|NZDT)\b/
const SKIP_AMPM = /(?:^|[^a-z])[ap]\.?m\.?(?![a-z])/i
const PERIOD = '(上午|早上|清晨|中午|下午|傍晚|晚上|晚間|夜間)?\\s*'
const CLOCK = '(\\d{1,2})\\s*(?:[:：]\\s*(\\d{2})|時\\s*(?:(\\d{1,2})\\s*分|半)?|點\\s*(?:(\\d{1,2})\\s*分|半)?)'
const TIME_RE = new RegExp(PERIOD + CLOCK, 'g')
const RANGE_SEP = /^\s*(?:[~～\-－–—至到]|\s)\s*$/

function to24 (period, h) {
  if (h > 23) return null
  if (!period) return h
  if (/下午|傍晚|晚上|晚間|夜間/.test(period)) {
    if (h === 0) return null                                    // 「晚上 0:00」
    if (h === 12 && /晚上|晚間|夜間/.test(period)) return null   // 「晚上 12:00」是午夜還是中午說不準
    return h < 12 ? h + 12 : h
  }
  if (period === '中午') return h <= 2 ? h + 12 : h
  return h   // 上午／早上／清晨（「上午9:00～12:00」的 12 是中午，不是午夜）
}

function readClock (m) {
  const half = /半/.test(m[0])
  const min = m[3] || m[4] || m[5]
  let minute = half ? 30 : 0
  if (min) minute = Number(min)
  return { period: m[1] || null, h: Number(m[2]), m: minute }
}

function fmt (h, m) {
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m
}

export function parseTimeRange (text) {
  if (typeof text !== 'string' || SKIP_TIME.test(text) || SKIP_AMPM.test(text)) return null
  const found = []
  TIME_RE.lastIndex = 0
  for (let m = TIME_RE.exec(text); m && found.length < 2; m = TIME_RE.exec(text)) {
    // 「2027/1/4」「12/19」的數字不是時間：前一個字是 / . 或數字就略過（- 不算：「15:00-16:30」的 16:30 要留）
    const before = text.charAt(m.index - 1)
    if (/[\d/.]/.test(before) && !m[1]) continue
    found.push({ c: readClock(m), at: m.index, end: m.index + m[0].length })
  }
  if (!found.length) return null
  const a = found[0].c
  const sh = to24(a.period, a.h)
  if (sh === null || a.m > 59) return null
  const out = { start: fmt(sh, a.m), end: null }
  if (found[1] && RANGE_SEP.test(text.slice(found[0].end, found[1].at))) {
    const b = found[1].c
    let eh = to24(b.period || a.period, b.h)
    // 「晚上8:00–9:30」第二個沿用晚上；「上午10時至中午12時」第二個自己有時段
    if (eh !== null && b.m <= 59 && eh * 60 + b.m > sh * 60 + a.m) out.end = fmt(eh, b.m)
  }
  return out
}

// 「費用：」的值 → { free: true } 或 { price: 2300, currency: 'TWD' }；看不準就 null（寧可不給、不給錯的）
// 金額一定要緊貼幣別記號（NT$500、500元、HK$2,430、RM 50）；「前 50 名」「元旦」「元大銀行帳號」不算
// 不用後顧斷言（舊版 Safari 不支援，前端也會載這支），邊界一律用「前一個字不是數字」的捕捉群組
const NUM = '((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)'
const PREFIX = [
  [/^(?:NT\$|NTD|新台幣|新臺幣|台幣|臺幣)$/, 'TWD'],
  [/^(?:HK\$|HKD|港幣)$/, 'HKD'],
  [/^(?:RM|MYR)$/, 'MYR'],
  [/^(?:S\$|SGD)$/, 'SGD'],
  [/^(?:US\$|USD)$/, 'USD'],
  [/^(?:MOP)$/, 'MOP'],
  [/^\$$/, null]
]
const SUFFIX = [
  [/^(?:港元|港幣|HKD)$/, 'HKD'],
  [/^(?:令吉|MYR)$/, 'MYR'],
  [/^(?:新幣|SGD)$/, 'SGD'],
  [/^(?:美元|美金|USD)$/, 'USD'],
  [/^(?:澳門元|葡幣|MOP)$/, 'MOP'],
  [/^(?:TWD|NTD)$/, 'TWD'],
  [/^(?:元|圓|塊)$/, null]
]
const PREFIX_RE = new RegExp('(^|[^A-Za-z0-9$])(NT\\$|NTD|新台幣|新臺幣|台幣|臺幣|HK\\$|HKD|港幣|RM|MYR|S\\$|SGD|US\\$|USD|MOP|\\$)\\s*' + NUM + '(?![\\d,])', 'g')
const SUFFIX_RE = new RegExp('(^|[^\\d,.])' + NUM + '\\s*(港元|港幣|HKD|令吉|MYR|新幣|SGD|美元|美金|USD|澳門元|葡幣|MOP|TWD|NTD|元|圓|塊)', 'g')
const DATE_RES = [
  /(^|[^\d])(?:19|20)\d{2}\s*[/.-]\s*(?:0?[1-9]|1[0-2])(?:\s*[/.-]\s*(?:0?[1-9]|[12]\d|3[01]))?(?!\d)/g,   // 2027/1/4、2027-01
  /(^|[^\d])(?:19|20)\d{2}\s*年/g,
  /(^|[^\d])(?:0?[1-9]|1[0-2])\s*月\s*(?:0?[1-9]|[12]\d|3[01])\s*[日號]?/g,
  /(^|[^\d])(?:0?[1-9]|1[0-2])\s*\/\s*(?:0?[1-9]|[12]\d|3[01])(?![\d/])/g                                  // 1/4、12/31
]
const NOT_FREE = /(?:非|不|並非|不是|沒有)\s*免費|免費(?:名額|停車|接駁|供應|提供|茶點|午餐|晚餐|餐點|飲料|贈品|講義|入場券|資料)/

function markCurrency (table, mark) {
  for (let i = 0; i < table.length; i++) if (table[i][0].test(mark)) return { cur: table[i][1] }
  return null
}

export function parseFee (text, country) {
  if (typeof text !== 'string' || !text.trim()) return null
  let t = text.replace(/https?:\/\/\S+/g, ' ')   // 網址裡的數字、forms 的 rm 不算
  DATE_RES.forEach((re) => { t = t.replace(re, '$1 ') })
  const amounts = []
  PREFIX_RE.lastIndex = 0
  for (let m = PREFIX_RE.exec(t); m; m = PREFIX_RE.exec(t)) amounts.push({ n: Number(m[3].replace(/,/g, '')), c: markCurrency(PREFIX, m[2]) })
  SUFFIX_RE.lastIndex = 0
  for (let m = SUFFIX_RE.exec(t); m; m = SUFFIX_RE.exec(t)) amounts.push({ n: Number(m[2].replace(/,/g, '')), c: markCurrency(SUFFIX, m[3]) })
  const c = (country || '').trim()
  let local = null
  if (c === '台灣' || c === '臺灣') local = 'TWD'
  else if (c === '香港') local = 'HKD'
  // 範圍（1200-1850元、500/800元）：只有後面那個數字貼著「元」，前面那個也要算進來 → 有其他數字就不給
  const allNums = (t.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => Number(n.replace(/,/g, ''))).filter((n) => n > 0)
  if (!amounts.length) {
    if (allNums.length) return null               // 「前 50 名免費」：有數字但不是金額 → 說不準
    if (NOT_FREE.test(t)) return null
    return /免費|不收費|免收費|免報名費/.test(t) ? { free: true } : null
  }
  // 有金額又有「免費」（200元，新朋友免費）：只給一個價錢會漏掉免費那檔 → 寧可不給（小布 12/22，Asana 1221761359507731）
  if (/免費|不收費|免收費|免報名費/.test(t)) return null
  const values = amounts.map((a) => a.n).filter((n, i, arr) => arr.indexOf(n) === i)
  if (values.length !== 1 || values[0] <= 0) return null
  if (allNums.some((n) => n !== values[0])) return null
  const curs = amounts.map((a) => (a.c && a.c.cur) || local).filter((x, i, arr) => arr.indexOf(x) === i)
  if (curs.length !== 1 || !curs[0]) return null
  return { price: values[0], currency: curs[0] }
}

// 「講員：」那行 → ['王大明牧師', '李小華傳道']；看不準就 null（寧可不給、不給錯的）
// 括號裡的頭銜／單位拿掉；用 、，,／/；; 分開；整行太長、像句子、有網址或冒號（同一行還接別的欄位）、還沒定（待定、另行公布）都不給
const SPEAKER_TBD = /待定|未定|另行公[布佈告]|敬請期待|稍後公[布佈告]|TBA|TBD/i
export function parsePerformers (text) {
  if (typeof text !== 'string') return null
  const t = text.trim()
  if (!t || Array.from(t).length > 80 || /https?:\/\/|[。！？!?：:]/.test(t) || SPEAKER_TBD.test(t)) return null
  const names = t
    .replace(/（[^）]*）|\([^)]*\)|【[^】]*】|\[[^\]]*\]/g, ' ')
    .split(/[、，,／/；;]/)
    .map((n) => n.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  if (!names.length || names.length > 6) return null
  if (names.some((n) => Array.from(n).length > 30 || /^\d+$/.test(n))) return null
  return names.filter((n, i, arr) => arr.indexOf(n) === i)
}

// 整理一則活動的重點：給 JSON-LD 與畫面共用
// post：/api/v1/posts/:hid 回的樣子（startDate ISO、fee、place、address、country、url、content）
export function eventFacts (post) {
  if (!post) return null
  const lines = contentLines(post.content)
  const startYmd = taipeiDate(post.startDate)
  const endYmd = taipeiDate(post.endDate)
  const timeText = findLabeled(lines, RE.time)
  const feeText = (typeof post.fee === 'string' && post.fee.trim()) || findLabeled(lines, RE.fee)
  const country = (post.country || '').trim()

  // 只有單日活動、而且在 UTC+8 的地區，才把內文的幾點幾分接到日期上
  let clock = null
  if (timeText && startYmd && startYmd === endYmd && UTC8.indexOf(country) >= 0) {
    clock = parseTimeRange(timeText)
  }

  const fee = parseFee(feeText, country)
  let offerCurrency = null
  if (fee) offerCurrency = fee.free ? (Object.prototype.hasOwnProperty.call(CURRENCY_BY_COUNTRY, country) ? CURRENCY_BY_COUNTRY[country] : null) : fee.currency

  const place = (post.place || '').trim()
  const address = (post.address || '').trim()
  let where = place && address && address !== place ? `${place}（${address}）` : (place || address)
  if (!where && isHttpUrl(post.url)) where = '線上'

  let when = null
  if (startYmd) {
    when = showDate(startYmd) + (endYmd && endYmd !== startYmd ? '～' + showDate(endYmd) : '')
    if (timeText) when += '；' + cut(timeText, 60)
  }

  const performers = parsePerformers(findLabeled(lines, RE.speaker))
  const registerUrl = findRegisterUrl(lines)
  const link = isHttpUrl(post.url) ? post.url.trim() : null

  return {
    startYmd,
    endYmd,
    clock,
    fee,
    offerCurrency,
    performers,
    registerUrl,
    rows: [
      ['時間', when],
      ['地點', where ? cut(where, 120) : null],
      ['對象', (() => { const a = findLabeled(lines, RE.audience); return a ? cut(a, 80) : null })()],
      ['費用', feeText ? cut(feeText, 80) : null],
      ['報名', registerUrl],
      ['網址', link && link !== registerUrl ? link : null]
    ].filter((r) => r[1])
  }
}

// 純文字版（llms.txt、測試用）：「時間：…」一行一項
export function factsText (facts) {
  return facts ? facts.rows.map((r) => r[0] + '：' + r[1]).join('\n') : ''
}

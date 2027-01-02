// 從一段中文文字裡切出網址，內文連結、報名按鈕、重點摘要共用（1.7.0；小鹿 1/2 兩次審查）
// 難處：網址裡可以有中文（/中文活動、/611學房），說明文字也常常直接接在網址後面（/apply請報名），光看字元分不出來。
// 原則：認得出是說明文字才切；分不出來就保留整串（跟 1.6.0 以前一樣，不讓原本打得開的網址變壞）。
// 規則照 2027-01-02 正式站活動內文統計決定：
//   1. 中文接在 / = ? & # _ - + 後面，或同一段路徑前面已經有中文 → 是網址（/活動、?q=活動、/活動2027報名）
//   2. 前面是年份，或後面是檔名、資料夾                            → 是網址（/2027報名、/05報名表.doc、/a報名/）
//   3. 接在英文、數字後面，開頭是 CLEAR 那些字（或、請、寄至…）  → 是說明文字，網址到此為止（/apply請報名）
//      這些字只會出現在句子裡，不會拿來當網頁名稱
//   4. 開頭是 NAME_LIKE 那些字（報名、下載、購票…）：句子裡會寫，也有人拿來當網頁名稱（/611報名），光看字分不出來
//      前面是檔名（recruit.htm下載）或編號參數（?id=1下載）→ 網址已經完整，後面是說明文字
//      其他                                                     → 分不出來，保留整串，不產生可能指錯頁的短網址（小秘 1/2）
//   5. 短網址、代碼網址（SHORT）的代碼只有英文、數字             → 後面的中文是說明文字
//      直接接半形括號說明的也是（…163(12月15日啟售)）
//      中文前面是多出來的右括號（網站：a.org/)下載）也結束
//      除了 3、4、5，其他接在英文、數字後面的中文                → 分不出來，保留（/611學房）
//   6. 網域：中文要接在 // 或 . 後面、而且後面還有「.」才算（www.歌仔戲.tw）；www.ccnda.org下載報名表 不算
//   7. 全形標點、空白、看不見的字元、表情符號                      → 一律結束
// 已知限制（都跟 1.6.0 以前一樣，會多出中文）：/apply/請報名（前面是 /）、/bbb下載訂購單（第 4 點）、開頭不在清單裡的說明文字。

const URL_SAFE = /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]$/
const WORD = '\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u024f\\u3005\\u3040-\\u30fa\\u30fc-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff'
const IS_WORD = new RegExp('^[' + WORD + ']$')
const JOIN = /[/=?&#_\-+]$/
const YEAR = /(^|[^0-9])(19|20)[0-9]{2}$/
const FILE_OR_DIR = new RegExp('^([' + WORD + 'A-Za-z0-9_\\-]+\\.(html?|php|aspx?|jsp|pdf|docx?|xlsx?|pptx?|odt|jpe?g|png|gif|zip|rar|mp3|mp4)(?![A-Za-z0-9])|[' + WORD + ']+/)', 'i')
// 只會出現在句子裡的開頭：直接切
const CLEAR = /^(或|[請请]|敬[請请]|[並并](至|到|下|填|[請请]|於|于|且)|[進进]入|前往|填[寫写表妥]|寄[至到給给]|[電电](洽|話|话|[郵邮])|洽[詢询]?|致[電电]|[來来][電电]|[點点][閱阅选選擊击]|提交|完成|索取|私[訊讯]|[歡欢]迎|直接|[掃扫]描|即可|地址)/
// 也可能是網頁名稱的開頭：前面的網址已經完整（ENDED）才切
const NAME_LIKE = /^([報报]名|[網网][上路]|[線线]上|查[詢询]|下[載载]|[傳传]真|[參参](考|[閱阅])|[購购]票|[訂订]票|[詳详](情|[見见細细])|[瀏浏][覽览]|[觀观]看|登[入錄录]|加入|截止|上[網网])/
const ENDED = /(\.(html?|php|aspx?|jsp|pdf|docx?|xlsx?|pptx?|odt|jpe?g|png|gif|zip|rar|mp3|mp4)|[?&][^=&#?]*=[0-9]+)$/i
const SHORT = /^(https?:)?\/\/(www\.)?(bit\.ly|goo\.gl|forms\.gle|reurl\.cc|pse\.is|lin\.ee|youtu\.be|wa\.me|m\.me|tinyurl\.com|trly\.me)\//i
const IN_PAREN = /[A-Za-z0-9]\([^()/]*$/ // 網址後面直接加括號說明：…163(12月15日啟售)
const HOST_LABEL = new RegExp('^[' + WORD + 'A-Za-z0-9\\-]+\\.[' + WORD + 'A-Za-z0-9]')
const TRAILING_PUNCT = /[.,;:!?'"*]$/

function count (s, ch) {
  return s.split(ch).length - 1
}

function trimEnd (t) {
  for (;;) {
    if (TRAILING_PUNCT.test(t)) t = t.slice(0, -1)
    else if (t.slice(-1) === ')' && count(t, ')') > count(t, '(')) t = t.slice(0, -1)
    else if (t.slice(-1) === ']' && count(t, ']') > count(t, '[')) t = t.slice(0, -1)
    else return t
  }
}

// raw：從網址開頭起的一段文字（有沒有 http:// 都可以）→ 真正是網址的部分
export function trimUrlText (raw) {
  const s = String(raw)
  const scheme = /^([a-z][a-z0-9+.-]*:)?\/\//i.exec(s)
  const hostStart = scheme ? scheme[0].length : 0
  let inHost = true
  let segHasWord = false // 這一段（兩個 / ? & # 之間）已經有算進網址的中文
  let i = 0
  for (; i < s.length; i++) {
    const ch = s[i]
    if (URL_SAFE.test(ch)) {
      if (i >= hostStart && /[/?&#]/.test(ch)) {
        inHost = false
        segHasWord = false
      }
      continue
    }
    if (!IS_WORD.test(ch)) break
    if (segHasWord) continue
    const before = s.slice(0, i)
    const after = s.slice(i)
    if (before.slice(-1) === ')' && count(before, ')') > count(before, '(')) break // （網站 https://a.org/)下載：括號是外面的
    const ok = inHost
      ? (i === hostStart || before.slice(-1) === '.') && HOST_LABEL.test(after)
      : JOIN.test(before) || YEAR.test(before) || FILE_OR_DIR.test(after) || !(CLEAR.test(after) || (NAME_LIKE.test(after) && ENDED.test(before)) || SHORT.test(s) || IN_PAREN.test(before))
    if (!ok) break
    segHasWord = true
  }
  let t = s.slice(0, i)
  // 停在半形括號裡面（…163(12月15日啟售)）：括號整個是說明文字
  if (i < s.length && count(t, '(') > count(t, ')')) t = t.slice(0, t.lastIndexOf('('))
  return trimEnd(t)
}

// 一行文字裡的第一個 http(s) 網址；沒有回 null
export function firstHttpUrl (text) {
  const m = /https?:\/\/[^\s\u3000<>"]+/i.exec(String(text === null || text === undefined ? '' : text))
  if (!m) return null
  const url = trimUrlText(m[0])
  return /^https?:\/\/[^/?#\s]+/i.test(url) ? url : null
}

// 刊登者填在「報名網址」欄的整串網址：整欄就是網址，中文全部保留；只放行 http／https，其他（javascript:、沒有 http 的）回 null
export function safeHttpHref (v) {
  if (typeof v !== 'string') return null
  const u = v.replace(/[\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufffd]/g, '').trim()
  return /^https?:\/\/[^/?#\s]+[^\s]*$/i.test(u) ? u : null
}

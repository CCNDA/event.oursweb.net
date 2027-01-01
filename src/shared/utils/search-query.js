// 公開搜尋的關鍵字整理（前端搜尋框、/search?q=、/api/v1/searches 共用，2026-12-25）
// - 不是字串（?q=a&q=b 會變陣列、物件）→ 空字串
// - 空字元（%00）去掉：PostgreSQL 的文字不收，留著會 500
// - 前後空白去掉、中間連續空白併成一個
// - 最長 SEARCH_QUERY_MAX 字，超過截掉（擋超長字串拖慢 LIKE）
export const SEARCH_QUERY_MAX = 100

export function normalizeQuery (q) {
  if (typeof q !== 'string') return ''
  return q.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, SEARCH_QUERY_MAX)
}

// LIKE 的跳脫字元。用「!」不用反斜線：反斜線在 PostgreSQL（standard_conforming_strings）
// 與 SQLite 的字串常值規則不同，「!」兩邊都是普通字元，ESCAPE '!' 寫法一致
export const LIKE_ESCAPE_CHAR = '!'

// 使用者輸入的 % _ 當一般字元比對，不當萬用字元（輸入「%」不會變成列出全部）
export function escapeLike (s) {
  return String(s).replace(/[!%_]/g, (c) => LIKE_ESCAPE_CHAR + c)
}

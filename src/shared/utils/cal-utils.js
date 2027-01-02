// 月曆（/w/cal）每一天要標什麼：資料來自 GET /api/v1/cals?action=countPostInMonth（countPerDayInMonth）
//   count[d]      ：d 日進行中的活動數（點那一天，下方列表列的就是這些）
//   countStart[d] ：d 日開始的活動數
// 陣列索引是「幾號」（1～31），count[0] 是當月總數；沒資料的日子是空位或 null
function toCount (arr, date) {
  if (!arr || typeof date !== 'number' || date < 1 || date > 31) return 0
  const n = +arr[date]
  return isFinite(n) && n > 0 ? Math.floor(n) : 0
}

export const CAL_COUNT_MAX = 99

// 回傳 { total, starts, label }：label 是格子裡顯示的數字＝當天「開始」的活動數
// （0 則不顯示、超過 99 顯示 99+）。不用進行中的 total：長期刊登每天都算進去，等於每格都有標記
export function calDayMark (cals, date) {
  const total = toCount(cals && cals.count, date)
  const starts = toCount(cals && cals.countStart, date)
  let label = ''
  if (starts > CAL_COUNT_MAX) label = CAL_COUNT_MAX + '+'
  else if (starts > 0) label = String(starts)
  return { total, starts, label }
}

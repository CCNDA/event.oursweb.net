// 網站版號（熊叔叔 2026-12-11 TG「活動網站需要版號」→ 從 1.3.0 起算）
// 讀 repo 根目錄 VERSION，程序啟動時讀一次；讀不到就回空字串（頁尾不顯示，不讓網站壞掉）
import fs from 'fs'
import path from 'path'

let cached = null

export function siteVersion() {
  if (cached !== null) return cached
  try {
    const v = fs.readFileSync(path.resolve(__dirname, '../../VERSION'), 'utf8').trim()
    cached = /^\d+\.\d+\.\d+$/.test(v) ? v : ''
  } catch (e) {
    cached = ''
  }
  return cached
}

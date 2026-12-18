// 上傳檔放哪個資料夾、超過大小時怎麼清（uploads.js 用，2026-12-18）
// 1. 日期資料夾每次上傳時再算：原本在模組載入時算一次，過了午夜新檔還放在程式啟動那天
// 2. 超過大小上限時刪掉寫了一半的檔：file.path 已經是完整路徑，刪除要帶 callback（Node 新版沒帶會直接丟例外）
import fs from 'fs'
import path from 'path'
import moment from 'moment'

export const UPLOAD_ROOT = './uploads'

export function uploadDay (now) {
  return moment(now || undefined).format('YYYYMMDD')
}

// multer 0.1.x 的 changeDest：回傳這次要寫入的資料夾（要先存在，createWriteStream 不會幫忙建）
export function changeDest (dest, req, res, now) {
  const dir = path.join(dest || UPLOAD_ROOT, uploadDay(now))
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

// 從存好的檔案路徑取回日期資料夾名稱（給 R2 key 與回應的 name 用，跟實際存的位置一致）
export function dayOf (filePath) {
  return path.basename(path.dirname(filePath))
}

export function onFileSizeLimit (file) {
  file.failed = true
  fs.unlink(file.path, (err) => {
    if (err && err.code !== 'ENOENT') {
      console.error('[uploads] 刪除超過大小的檔失敗', file.path, err.message)
    }
  })
}

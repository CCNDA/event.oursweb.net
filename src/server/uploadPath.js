import path from 'path'

// 本機上傳檔的根目錄（跟原本 appView 用 path.join(__dirname, '../../', '/uploads/...') 指到的同一個地方）
export const UPLOAD_ROOT = path.resolve(__dirname, '../../uploads')

// 把請求的 /uploads/... 轉成上傳目錄裡的實體路徑。
// 不是 /uploads/ 開頭、沒有檔名、含 NUL、或整理後跑到上傳目錄外面，一律回 null（呼叫端回 404）。
// 不做 URL 解碼：跟原本一樣照原字串找檔，%2e 之類不會變成上一層。
export function resolveUploadPath (reqPath, root = UPLOAD_ROOT) {
  if (typeof reqPath !== 'string' || reqPath.indexOf('/uploads/') !== 0) return null
  const rel = reqPath.slice('/uploads/'.length)
  if (!rel || rel.indexOf('\0') !== -1) return null
  const full = path.resolve(root, rel)
  if (full.indexOf(root + path.sep) !== 0) return null
  return full
}

// R2 用的物件鍵：上傳目錄裡的相對路徑，分隔符一律 /
export function uploadKeyOf (full, root = UPLOAD_ROOT) {
  return path.relative(root, full).split(path.sep).join('/')
}

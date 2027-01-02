export function getFileExt (filename) {
  return filename.split('.').pop()
}

export function getFileName (filename) {
  return filename.split('/').pop()
}

export function checkImageFile (file) {
  if (getFileExt(file) === 'pdf' ||
      getFileExt(file) === 'doc' ||
      getFileExt(file) === 'docx') {
    return false
  }

  return true
}

// 附件顯示名稱：臉書下載下來的檔名（例 123456_789012_3456789_n.jpg）或
// 超過 40 字又沒有空白的長串，改顯示「附件 1（JPG）」；連結 href 不變。
// 文字走多語系，translate(鍵, 參數) 由畫面傳進來。
// 上傳時會在檔名後面接 _<13 位毫秒時間戳>（services/v1/uploads.js 的 rename），判斷前先去掉。
const FB_AUTO_NAME = /^\d+(_\d+){2,}_[a-z]$/i
const UPLOAD_STAMP = /_\d{13}$/

export function isAutoFileName (file) {
  const base = getFileName(String(file || ''))
  const dot = base.lastIndexOf('.')
  const stem = (dot > 0 ? base.slice(0, dot) : base).replace(UPLOAD_STAMP, '')
  if (FB_AUTO_NAME.test(stem)) return true
  return stem.length > 40 && !/\s/.test(stem)
}

export function attachmentLabel (file, index, translate) {
  if (!isAutoFileName(file)) return getFileName(String(file || ''))
  const base = getFileName(String(file || ''))
  const dot = base.lastIndexOf('.')
  const ext = dot > 0 ? base.slice(dot + 1).toUpperCase() : ''
  return ext
    ? translate('a11y.attachment_ext', { n: index + 1, ext })
    : translate('a11y.attachment', { n: index + 1 })
}

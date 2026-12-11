// 上傳檔放 Cloudflare R2（Asana 1220564439697144；熊叔叔 12/7 定獨立貯體 event，小秘 12/9 定公開網域 img.oursweb.net）
// 設定：環境變數優先，沒有就讀 R2_ENV_FILE（預設工作目錄下的 r2.env，被 .gitignore 的 *.env 擋住）。
//   R2_ACCOUNT_ID、R2_ACCESS_KEY_ID、R2_SECRET_ACCESS_KEY、R2_BUCKET：寫入用（四個都有才啟用）
//   R2_PUBLIC_BASE：公開網址開頭，例如 https://img.oursweb.net（/uploads/* 本機沒有檔案時 302 過去）
// 用 Node 內建 crypto／https 簽 SigV4，不加新套件。
import fs from 'fs'
import path from 'path'
import https from 'https'
import crypto from 'crypto'

const KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_BASE']

function readEnvFile (file) {
  const out = {}
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    return out
  }
  text.split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (m && KEYS.indexOf(m[1]) >= 0) {
      out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
    }
  })
  return out
}

let cached = null
export function config () {
  if (cached) return cached
  const file = process.env.R2_ENV_FILE || path.join(process.cwd(), 'r2.env')
  const fromFile = readEnvFile(file)
  const c = {}
  KEYS.forEach((k) => { c[k] = process.env[k] || fromFile[k] || '' })
  c.publicBase = c.R2_PUBLIC_BASE.replace(/\/+$/, '')
  c.canWrite = !!(c.R2_ACCOUNT_ID && c.R2_ACCESS_KEY_ID && c.R2_SECRET_ACCESS_KEY && c.R2_BUCKET)
  cached = c
  return c
}

// 測試用：換設定後清快取
export function resetConfig () { cached = null }

function hmac (key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest()
}
function sha256hex (data) {
  return crypto.createHash('sha256').update(data).digest('hex')
}
// S3 物件路徑：每段 encodeURIComponent，再補 RFC3986 的 !'()*
function encodeKey (key) {
  return key.split('/').map((s) => encodeURIComponent(s).replace(/[!'()*]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase())).join('/')
}

// 回傳簽好的請求參數（拆出來好測）
export function signPut (c, key, body, contentType, now, method) {
  const host = c.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com'
  const amzDate = (now || new Date()).toISOString().replace(/[:-]|\.\d{3}/g, '')
  const day = amzDate.slice(0, 8)
  const uri = '/' + c.R2_BUCKET + '/' + encodeKey(key)
  const payloadHash = sha256hex(body)
  const headers = {
    'content-type': contentType || 'application/octet-stream',
    host: host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate
  }
  const names = Object.keys(headers).sort()
  const canonical = [method || 'PUT', uri, '', names.map((n) => n + ':' + headers[n] + '\n').join(''), names.join(';'), payloadHash].join('\n')
  const scope = day + '/auto/s3/aws4_request'
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n')
  const kSigning = hmac(hmac(hmac(hmac('AWS4' + c.R2_SECRET_ACCESS_KEY, day), 'auto'), 's3'), 'aws4_request')
  const signature = crypto.createHmac('sha256', kSigning).update(toSign, 'utf8').digest('hex')
  headers.authorization = 'AWS4-HMAC-SHA256 Credential=' + c.R2_ACCESS_KEY_ID + '/' + scope + ', SignedHeaders=' + names.join(';') + ', Signature=' + signature
  headers['content-length'] = String(body.length)
  return { host: host, path: uri, headers: headers }
}

// 把本機檔案傳到 R2，key 例如 20261209/abc_1765.jpg；回 Promise<狀態碼>，非 2xx 會 reject
export function putFile (localPath, key, contentType) {
  const c = config()
  if (!c.canWrite) return Promise.reject(new Error('R2 沒設定'))
  return new Promise((resolve, reject) => {
    fs.readFile(localPath, (err, body) => {
      if (err) return reject(err)
      const s = signPut(c, key, body, contentType)
      const req = https.request({ method: 'PUT', host: s.host, path: s.path, headers: s.headers, timeout: 30000 }, (res) => {
        res.resume()
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) resolve(res.statusCode)
          else reject(new Error('R2 PUT ' + res.statusCode))
        })
      })
      req.on('timeout', () => req.destroy(new Error('R2 PUT timeout')))
      req.on('error', reject)
      req.end(body)
    })
  })
}

// /uploads/<rest> → 公開網址；沒設定回 null
export function publicUrl (rest) {
  const c = config()
  if (!c.publicBase) return null
  const clean = String(rest || '').replace(/^\/+/, '')
  // 先解碼再檢查，%2e%2e 也擋得到（小布 12/9 審查 B）
  const parts = clean.split('/').map(decodeURIComponentSafe)
  if (!clean || parts.some((s) => s === '..' || s === '.' || s === '' || s.indexOf('/') >= 0 || s.indexOf('\\') >= 0)) return null
  return c.publicBase + '/' + parts.map((s) => encodeURIComponent(s)).join('/')
}

function decodeURIComponentSafe (s) {
  try { return decodeURIComponent(s) } catch (e) { return s }
}

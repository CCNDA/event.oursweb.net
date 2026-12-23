// /uploads/* 只能讀上傳目錄裡的檔（uploadPath.js＋appView，2026-12-24）
// 跑法：make test-spec（NODE_ENV=test）
import { expect } from 'chai'
import fs from 'fs'
import http from 'http'
import path from 'path'
import koa from 'koa'
import { resolveUploadPath, uploadKeyOf, UPLOAD_ROOT } from 'src/server/uploadPath'
import appView from 'src/server/appView'

const root = '/srv/x/uploads'

describe('上傳檔路徑：只能在上傳目錄裡', function () {
  it('一般檔名照常對到上傳目錄裡', function () {
    expect(resolveUploadPath('/uploads/20261224/a.jpg', root)).to.equal('/srv/x/uploads/20261224/a.jpg')
    expect(resolveUploadPath('/uploads/a/../b.jpg', root)).to.equal('/srv/x/uploads/b.jpg')
  })
  it('跑到上傳目錄外面回 null', function () {
    expect(resolveUploadPath('/uploads/../config/default.json', root)).to.equal(null)
    expect(resolveUploadPath('/uploads/../../etc/passwd', root)).to.equal(null)
    expect(resolveUploadPath('/uploads/a/../../config/x.json', root)).to.equal(null)
    expect(resolveUploadPath('/uploads/../uploads-evil/x', root)).to.equal(null)
    expect(resolveUploadPath('/uploads/..', root)).to.equal(null)
  })
  it('沒有檔名、含 NUL、不是 /uploads/ 開頭回 null', function () {
    expect(resolveUploadPath('/uploads/', root)).to.equal(null)
    expect(resolveUploadPath('/uploads/a\0.jpg', root)).to.equal(null)
    expect(resolveUploadPath('/other/a.jpg', root)).to.equal(null)
    expect(resolveUploadPath(undefined, root)).to.equal(null)
  })
  it('不做 URL 解碼（%2e%2e 不算上一層）', function () {
    expect(resolveUploadPath('/uploads/%2e%2e/config/x', root)).to.equal('/srv/x/uploads/%2e%2e/config/x')
  })
  it('R2 鍵是上傳目錄裡的相對路徑', function () {
    expect(uploadKeyOf('/srv/x/uploads/20261224/a.jpg', root)).to.equal('20261224/a.jpg')
  })
})

describe('上傳檔路由：原始請求帶上一層片段也讀不到程式目錄的檔', function () {
  let server
  before(function (done) {
    const app = koa()
    appView(app)
    server = app.listen(0, '127.0.0.1', done)
  })
  after(function () { server.close() })

  // 用 http.request 送原始路徑（superagent 會先把 ../ 整理掉）
  function rawGet (p) {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: server.address().port, path: p, method: 'GET' }, (res) => {
        let body = ''
        res.on('data', (c) => { body += c })
        res.on('end', () => resolve({ status: res.statusCode, body }))
      })
      req.on('error', reject)
      req.end()
    })
  }

  it('GET /uploads/../package.json → 404，內容不是 package.json', function *() {
    expect(fs.existsSync(path.resolve(UPLOAD_ROOT, '../package.json'))).to.equal(true)
    const res = yield rawGet('/uploads/../package.json')
    expect(res.status).to.equal(404)
    expect(res.body).to.not.contain('"name"')
  })

  it('GET /uploads/../config/test.json → 404', function *() {
    const res = yield rawGet('/uploads/../config/test.json')
    expect(res.status).to.equal(404)
    expect(res.body).to.not.contain('jwt')
  })
})

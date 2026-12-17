// 上傳：日期資料夾每次算、超過大小時刪檔不丟例外（upload-dest.js，2026-12-18）
// 跑法：make test-spec（NODE_ENV=test）
import { expect } from 'chai'
import fs from 'fs'
import os from 'os'
import path from 'path'
import koa from 'koa'
import multer from 'koa-multer'
import request from 'supertest'
import { uploadDay, changeDest, dayOf, onFileSizeLimit } from 'src/server/services/v1/upload-dest'

describe('上傳檔資料夾與大小上限', function () {
  let root
  beforeEach(function () {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'evup-'))
  })
  afterEach(function () {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('日期資料夾照上傳當下的時間算（跨午夜換資料夾）', function () {
    const before = new Date(2026, 11, 17, 23, 59, 59)
    const after = new Date(2026, 11, 18, 0, 0, 1)
    const d1 = changeDest(root, {}, {}, before)
    const d2 = changeDest(root, {}, {}, after)
    expect(path.basename(d1)).to.equal('20261217')
    expect(path.basename(d2)).to.equal('20261218')
    expect(fs.statSync(d2).isDirectory()).to.equal(true)
  })

  it('沒帶時間就用現在（不是模組載入那一刻）', function () {
    expect(uploadDay()).to.equal(uploadDay(new Date()))
  })

  it('資料夾已存在也不出錯', function () {
    const now = new Date(2026, 11, 18, 9, 0, 0)
    changeDest(root, {}, {}, now)
    expect(() => changeDest(root, {}, {}, now)).to.not.throw()
  })

  it('dayOf 從存檔路徑取回日期資料夾', function () {
    expect(dayOf(path.join('uploads', '20261218', 'a_1.pdf'))).to.equal('20261218')
  })

  it('超過大小：標記失敗、刪掉寫了一半的檔、不丟例外', function (done) {
    const dir = changeDest(root, {}, {}, new Date(2026, 11, 18, 9, 0, 0))
    const p = path.join(dir, 'big_1.pdf')
    fs.writeFileSync(p, Buffer.alloc(1024))
    const file = { path: p }
    expect(() => onFileSizeLimit(file)).to.not.throw()
    expect(file.failed).to.equal(true)
    setTimeout(() => {
      expect(fs.existsSync(p)).to.equal(false)
      done()
    }, 200)
  })

  it('檔案已經不在也不丟例外', function (done) {
    const file = { path: path.join(root, 'nope', 'x.pdf') }
    expect(() => onFileSizeLimit(file)).to.not.throw()
    setTimeout(done, 100)
  })

  it('實際走 multer 上傳 6MB：回應正常、程式不丟例外、半截檔被刪', function (done) {
    const app = koa()
    app.use(multer({
      putSingleFilesInArray: true,
      dest: root,
      changeDest: (dest, req, res) => changeDest(dest, req, res),
      rename: (fieldname, filename) => filename + '_' + Date.now(),
      limits: { fileSize: 1024 * 1024 * 5, files: 1 },
      onFileSizeLimit
    }))
    app.use(function *() {
      const key = Object.keys(this.req.files)[0]
      const f = this.req.files[key][0]
      this.body = { failed: !!f.failed, path: f.path }
    })
    request(app.listen())
      .post('/')
      .attach('file', Buffer.alloc(6 * 1024 * 1024, 1), 'big.pdf')
      .end((err, res) => {
        if (err) return done(err)
        try {
          expect(res.status).to.equal(200)
          expect(res.body.failed).to.equal(true)
          setTimeout(() => {
            try {
              expect(fs.existsSync(res.body.path)).to.equal(false)
              expect(path.basename(path.dirname(res.body.path))).to.equal(uploadDay())
              done()
            } catch (e) { done(e) }
          }, 300)
        } catch (e) { done(e) }
      })
  })

  it('實際走 multer 上傳 1KB：存進今天的資料夾', function (done) {
    const app = koa()
    app.use(multer({
      putSingleFilesInArray: true,
      dest: root,
      changeDest: (dest, req, res) => changeDest(dest, req, res),
      rename: (fieldname, filename) => filename + '_' + Date.now(),
      limits: { fileSize: 1024 * 1024 * 5, files: 1 },
      onFileSizeLimit
    }))
    app.use(function *() {
      const key = Object.keys(this.req.files)[0]
      const f = this.req.files[key][0]
      this.body = { failed: !!f.failed, path: f.path, day: dayOf(f.path) }
    })
    request(app.listen())
      .post('/')
      .attach('file', Buffer.alloc(1024, 1), 'small.pdf')
      .end((err, res) => {
        if (err) return done(err)
        try {
          expect(res.body.failed).to.equal(false)
          expect(res.body.day).to.equal(uploadDay())
          expect(fs.statSync(res.body.path).size).to.equal(1024)
          done()
        } catch (e) { done(e) }
      })
  })

  it('uploads.js 不再有模組載入時固定的 today', function () {
    const src = fs.readFileSync(path.join(__dirname, '../src/server/services/v1/uploads.js'), 'utf8')
    expect(src).to.not.match(/const today\s*=/)
    expect(src).to.match(/changeDest/)
  })
})

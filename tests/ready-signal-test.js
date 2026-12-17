// pm2 wait_ready：站聽好 port 之後要送 process.send('ready')（koa.js，2026-12-18）
// 跑法：make test-spec（NODE_ENV=test）
import { expect } from 'chai'
import { fork } from 'child_process'
import path from 'path'

describe('pm2 wait_ready：啟動完成會送 ready', function () {
  this.timeout(120000)

  it('用 fork 帶起整個站，120 秒內收到 ready', function (done) {
    const child = fork(path.join(__dirname, 'fixtures/start-app.js'), [], { silent: true })
    let finished = false
    const end = (err) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      child.kill('SIGKILL')
      done(err)
    }
    const timer = setTimeout(() => end(new Error('120 秒內沒收到 ready')), 110000)
    child.on('message', (msg) => {
      try {
        expect(msg).to.equal('ready')
        end()
      } catch (e) { end(e) }
    })
    child.on('exit', (code) => end(new Error('站在送 ready 之前就結束了，exit ' + code)))
  })

  it('ecosystem.config.js：wait_ready 開著、listen_timeout 有設而且至少 60 秒', function () {
    const eco = require(path.join(__dirname, '../ecosystem.config.js'))
    const app = eco.apps[0]
    expect(app.wait_ready).to.equal(true)
    expect(app.listen_timeout).to.be.a('number')
    expect(app.listen_timeout).to.be.at.least(60000)
  })
})

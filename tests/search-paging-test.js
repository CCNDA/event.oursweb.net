// 公開搜尋 scope=post 的 limit／offset 夾範圍（2026-12-24 小布審查建議）
// 跑法：make test-spec（NODE_ENV=test，用 storage/db.test.sqlite）
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import supertest from 'supertest'
import models from 'src/server/db/models'
import jwtAuth from 'src/server/passport/local-jwt'
import services from 'src/server/services'
import { searchPaging, SEARCH_MAX_LIMIT, SEARCH_DEFAULT_LIMIT } from 'src/server/services/v1/searches'

function buildApp () {
  const app = koa()
  app.use(mount('/api/v1', jwtAuth.initialize()))
  app.use(mount('/api/v1', services.v1))
  return app.listen()
}

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

describe('公開搜尋 scope=post：limit／offset 夾範圍', function () {
  it('searchPaging：上限 100、預設 20、offset 不小於 0、不是整數用預設', function () {
    expect(SEARCH_MAX_LIMIT).to.equal(100)
    expect(SEARCH_DEFAULT_LIMIT).to.equal(20)
    expect(searchPaging('0', '10')).to.deep.equal({ offset: 0, limit: 10 })
    expect(searchPaging('40', '100')).to.deep.equal({ offset: 40, limit: 100 })
    expect(searchPaging(undefined, undefined)).to.deep.equal({ offset: 0, limit: 20 })
    expect(searchPaging('0', '100000')).to.deep.equal({ offset: 0, limit: 100 })
    expect(searchPaging('0', '101')).to.deep.equal({ offset: 0, limit: 100 })
    for (const bad of ['0', '-1', 'abc', '1.5', '1e3', '', ' ', ['5', '6'], { a: 1 }, 'Infinity']) {
      expect(searchPaging('0', bad).limit, JSON.stringify(bad)).to.equal(20)
    }
    for (const bad of ['-5', 'abc', '2.5', ['1'], '']) {
      expect(searchPaging(bad, '10').offset, JSON.stringify(bad)).to.equal(0)
    }
  })

  describe('實際打 API', function () {
    let server
    before(function *() {
      yield models.sequelize.sync({ force: true })
      server = buildApp()
      const owner = yield models.users.create({ email: 'paging@example.org', name: 'paging', status: 0 })
      const rows = []
      for (let i = 0; i < 105; i++) rows.push({ uid: owner.id, title: `分頁搜尋測試 ${i}`, content: 'x', status: 0 })
      yield models.posts.bulkCreate(rows)
    })
    after(function () { server.close() })

    const q = (extra) => call(supertest(server).get('/api/v1/searches')
      .query(Object.assign({ scope: 'post', pattern: '分頁搜尋測試' }, extra)))

    it('limit=100000 只回 100 筆', function *() {
      const res = yield q({ limit: 100000 })
      expect(res.status).to.equal(200)
      expect(res.body).to.have.length(100)
    })
    it('沒帶 limit 回 20 筆；limit=abc 也是 20 筆', function *() {
      expect((yield q({})).body).to.have.length(20)
      expect((yield q({ limit: 'abc' })).body).to.have.length(20)
    })
    it('offset=100、limit=100 回剩下的 5 筆；offset=-5 當 0', function *() {
      expect((yield q({ offset: 100, limit: 100 })).body).to.have.length(5)
      expect((yield q({ offset: -5, limit: 10 })).body).to.have.length(10)
    })
  })
})

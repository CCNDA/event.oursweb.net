// 公開搜尋 /api/v1/searches?scope=post 不帶會員欄位（email 等）（2026-12-24）
// 跑法：make test-spec（NODE_ENV=test，用 storage/db.test.sqlite）
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import supertest from 'supertest'
import models from 'src/server/db/models'
import jwtAuth from 'src/server/passport/local-jwt'
import services from 'src/server/services'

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

describe('公開搜尋 scope=post：結果不帶發文者 email', function () {
  let server
  let owner

  before(function *() {
    yield models.sequelize.sync({ force: true })
    server = buildApp()
    owner = yield models.users.create({ email: 'poster-secret@example.org', name: 'poster', status: 0 })
    yield models.posts.create({ uid: owner.id, title: '聖誕晚會搜尋測試', content: 'x', status: 0 })
    yield models.posts.create({ uid: owner.id, title: '另一場', content: '內文有聖誕晚會搜尋測試', status: 0 })
    yield models.posts.create({ uid: owner.id, title: '聖誕晚會搜尋測試（下架）', content: 'x', status: 1 })
  })
  after(function () { server.close() })

  it('標題、內文都搜得到，下架的不出現', function *() {
    const res = yield call(supertest(server).get('/api/v1/searches')
      .query({ scope: 'post', pattern: '聖誕晚會搜尋測試' }))
    expect(res.status).to.equal(200)
    expect(res.body).to.be.an('array').with.length(2)
    expect(res.body.map(r => r.title).sort()).to.deep.equal(['另一場', '聖誕晚會搜尋測試'].sort())
  })

  it('回應裡沒有 email、也沒有任何 user.* 欄位', function *() {
    const res = yield call(supertest(server).get('/api/v1/searches')
      .query({ scope: 'post', pattern: '聖誕晚會搜尋測試' }))
    expect(res.text).to.not.contain('poster-secret@example.org')
    expect(res.text.toLowerCase()).to.not.contain('email')
    for (const row of res.body) {
      expect(Object.keys(row).filter(k => /^user\b|email|passwd/i.test(k))).to.deep.equal([])
    }
  })

  it('用發文者 email 當關鍵字搜不到東西', function *() {
    const res = yield call(supertest(server).get('/api/v1/searches')
      .query({ scope: 'post', pattern: 'poster-secret' }))
    expect(res.status).to.equal(200)
    expect(res.body).to.deep.equal([])
  })
})

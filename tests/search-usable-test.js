// 搜尋可用性（2026-12-25 正式站唯讀體驗檢查）
// - 頂端搜尋框看得見（白底、提示字「搜尋活動、教會、地點」）、放大鏡是 submit 按鈕
// - /search 有輸入框、照網址 ?q= 搜尋（原本不看 q，永遠列出長期公告），找不到時顯示「找不到符合的活動」
// - 手機選單加「活動月曆」「搜尋」
// - 搜尋 API：比對標題、內文、地點、主辦教會；% _ 當一般字元；空關鍵字回 []
// 跑法：make test-spec（NODE_ENV=test，用 storage/db.test.sqlite）
import { expect } from 'chai'
import koa from 'koa'
import mount from 'koa-mount'
import supertest from 'supertest'
import request from 'superagent'
import fs from 'fs'
import path from 'path'
import models from 'src/server/db/models'
import services from 'src/server/services'
import LOCAL_PATH from 'src/shared/utils/localpath'
import appView, { resetSitemapCache } from 'src/server/appView'
import { normalizeQuery, escapeLike, SEARCH_QUERY_MAX } from 'src/shared/utils/search-query'

function call (req) {
  return new Promise((resolve, reject) => {
    req.end((err, res) => (res ? resolve(res) : reject(err)))
  })
}

describe('搜尋關鍵字整理 normalizeQuery／escapeLike', function () {
  it('去頭尾空白、連續空白併一個、非字串當空、最長 100 字', function () {
    expect(normalizeQuery('  聖誕   晚會 ')).to.equal('聖誕 晚會')
    expect(normalizeQuery('   ')).to.equal('')
    expect(normalizeQuery(undefined)).to.equal('')
    expect(normalizeQuery(['a', 'b'])).to.equal('')
    expect(normalizeQuery({ a: 1 })).to.equal('')
    expect(normalizeQuery('聖\u0000誕')).to.equal('聖誕')
    expect(normalizeQuery('\u0000')).to.equal('')
    expect(SEARCH_QUERY_MAX).to.equal(100)
    expect(normalizeQuery('字'.repeat(300))).to.have.length(100)
  })
  it('% _ ! 前面加 !，其他字不動', function () {
    expect(escapeLike('100%')).to.equal('100!%')
    expect(escapeLike('a_b')).to.equal('a!_b')
    expect(escapeLike('好!')).to.equal('好!!')
    expect(escapeLike("O'Neil \\ 聖誕")).to.equal("O'Neil \\ 聖誕")
  })
})

describe('公開搜尋 API scope=post：比對欄位與跳脫', function () {
  let server
  let owner

  function buildApp () {
    const app = koa()
    app.use(mount('/api/v1', services.v1))
    return app.listen()
  }
  const q = (pattern) => call(supertest(server).get('/api/v1/searches')
    .query({ scope: 'post', pattern }))
  const titles = (res) => res.body.map((r) => r.title).sort()

  before(function *() {
    yield models.sequelize.sync({ force: true })
    server = buildApp()
    owner = yield models.users.create({ email: 'search-usable@example.org', name: 's', status: 0 })
    const base = { uid: owner.id, status: 0, content: '一般內文' }
    yield models.posts.bulkCreate([
      Object.assign({}, base, { title: '平安夜詩歌晚會' }),
      Object.assign({}, base, { title: '青年特會', content: '今年主題是平安夜' }),
      Object.assign({}, base, { title: '讀經營', place: '台北平安夜會館' }),
      Object.assign({}, base, { title: '禱告會', ocname: '平安夜長老教會' }),
      Object.assign({}, base, { title: '平安夜（已下架）', status: 1 }),
      Object.assign({}, base, { title: '奉獻達成 100% 感恩禮拜' }),
      Object.assign({}, base, { title: '小組 a_b 聚會' }),
      Object.assign({}, base, { title: '小組 axb 聚會' }),
      Object.assign({}, base, { title: '驚嘆號!特會' }),
      Object.assign({}, base, { title: "O'Neil 牧師分享" })
    ])
  })
  after(function () { server.close() })

  it('標題、內文、地點、主辦教會都搜得到，下架的不出現', function *() {
    const res = yield q('平安夜')
    expect(res.status).to.equal(200)
    expect(titles(res)).to.deep.equal(['平安夜詩歌晚會', '青年特會', '讀經營', '禱告會'].sort())
  })

  it('前後空白會去掉', function *() {
    expect(titles(yield q('  平安夜詩歌  '))).to.deep.equal(['平安夜詩歌晚會'])
  })

  it('空關鍵字、只有空白、沒帶 pattern、pattern 是陣列 → 空陣列（不再用 %% 列出全部）', function *() {
    for (const p of ['', '   ']) {
      const res = yield q(p)
      expect(res.status, JSON.stringify(p)).to.equal(200)
      expect(res.body, JSON.stringify(p)).to.deep.equal([])
    }
    const none = yield call(supertest(server).get('/api/v1/searches').query({ scope: 'post' }))
    expect(none.body).to.deep.equal([])
    const arr = yield call(supertest(server).get('/api/v1/searches?scope=post&pattern=' + encodeURIComponent('平安夜') + '&pattern=x'))
    expect(arr.status).to.equal(200)
    expect(arr.body).to.deep.equal([])
  })

  it('「%」只比對真的含 % 的活動，不會變成列出全部', function *() {
    expect(titles(yield q('%'))).to.deep.equal(['奉獻達成 100% 感恩禮拜'])
    expect(titles(yield q('%%'))).to.deep.equal([])
  })

  it('「_」只比對真的底線，不當任一字元（axb 不算）', function *() {
    expect(titles(yield q('a_b'))).to.deep.equal(['小組 a_b 聚會'])
    expect(titles(yield q('_'))).to.deep.equal(['小組 a_b 聚會'])
  })

  it('跳脫字元「!」本身也當一般字元', function *() {
    expect(titles(yield q('號!特'))).to.deep.equal(['驚嘆號!特會'])
    expect(titles(yield q('!'))).to.deep.equal(['驚嘆號!特會'])
  })

  it("單引號與 SQL 片段當一般文字：不出錯、不多回資料、資料表還在", function *() {
    expect(titles(yield q("O'Neil"))).to.deep.equal(["O'Neil 牧師分享"])
    for (const p of ["' OR 1=1 --", "%' OR '1'='1", "'); DROP TABLE posts; --", '<script>alert(1)</script>']) {
      const res = yield q(p)
      expect(res.status, p).to.equal(200)
      expect(res.body, p).to.deep.equal([])
    }
    expect(yield models.posts.count()).to.equal(10)
  })
})

describe('搜尋頁與頂端搜尋框（整頁 SSR：真的 API＋appView）', function () {
  let server
  let base
  let owner
  const origGet = request.get
  const stats = path.join(__dirname, '../storage/webpack-stats.json')
  let madeStats = false

  before(function *() {
    if (!fs.existsSync(stats)) {
      fs.writeFileSync(stats, JSON.stringify({ script: [], style: [] }))
      madeStats = true
    }
    yield models.sequelize.sync({ force: true })
    resetSitemapCache()
    const app = koa()
    app.use(function *(next) {
      this.getLocaleFromHeader = () => (this.get('accept-language') || '').split(',')[0] || undefined
      this.session = {}
      yield next
    })
    app.use(mount('/api/v1', services.v1))
    appView(app)
    server = yield new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    base = 'http://127.0.0.1:' + server.address().port
    request.get = function (url, ...rest) {
      let u = String(url)
      if (u.indexOf(LOCAL_PATH) === 0) u = base + u.slice(LOCAL_PATH.length)
      return origGet.call(request, u, ...rest)
    }
    owner = yield models.users.create({ email: 'search-page@example.org', name: 'p', status: 1 })
    yield models.posts.bulkCreate([
      { uid: owner.id, status: 0, title: '跨年禱告會搜尋頁測試', content: 'x', place: '台中' },
      // 開始日很晚的長期公告：原本 /search 不看 q、用 %% 搜全部時永遠排在最前面
      { uid: owner.id, status: 0, title: '長期公告甲', content: 'x', startDate: new Date('2099-01-01T00:00:00Z') },
      { uid: owner.id, status: 0, title: '長期公告乙', content: 'x', startDate: new Date('2098-01-01T00:00:00Z') }
    ])
  })
  after(function () {
    request.get = origGet
    server.close()
    if (madeStats) fs.unlinkSync(stats)
  })

  const page = (u) => call(supertest(server).get(u).set('Accept-Language', 'zh-TW'))
  const appHtml = (html) => {
    // 只看 React 畫出來的部分，不看 window.STATE_FROM_SERVER（那段另有 ssr-state-escape-test）
    const m = /<div id="app"[^>]*>([\s\S]*?)<\/div>\s*<script/.exec(html)
    return m ? m[1] : html
  }

  it('頂端搜尋框：GET /search 表單、name=q、提示字、aria-label、放大鏡是 submit 按鈕', function *() {
    const res = yield page('/home')
    expect(res.status).to.equal(200)
    const h = appHtml(res.text)
    expect(h).to.match(/<form[^>]*class="item header-search"[^>]*role="search"[^>]*action="\/search"[^>]*method="get"/)
    expect(h).to.contain('placeholder="搜尋活動、教會、地點"')
    expect(h).to.contain('aria-label="搜尋活動"')
    expect(h).to.match(/<button[^>]*type="submit"[^>]*class="header-search-button"[^>]*aria-label="搜尋"/)
    expect(h).to.not.contain('transparent icon input')
  })

  it('手機選單有「活動月曆」與「搜尋」', function *() {
    const h = appHtml((yield page('/home')).text)
    const mobile = h.slice(h.indexOf('tablet mobile only row'))
    expect(mobile).to.match(/href="\/w\/cal"[^>]*>(<[^>]+>)*活動月曆/)
    expect(mobile).to.match(/href="\/search"[^>]*>(<[^>]+>)*搜尋</)
  })

  it('/search?q=：輸入框帶入關鍵字、列出符合的活動、不列長期公告', function *() {
    const res = yield page('/search?q=' + encodeURIComponent('跨年禱告會'))
    expect(res.status).to.equal(200)
    const h = appHtml(res.text)
    expect(h).to.match(/<input[^>]*type="search"[^>]*name="q"[^>]*id="search-page-input"[^>]*value="跨年禱告會"/)
    expect(h).to.contain('跨年禱告會搜尋頁測試')
    expect(h).to.not.contain('長期公告甲')
    expect(h).to.not.contain('長期公告乙')
    expect(h).to.not.contain('找不到符合的活動')
  })

  it('/search 沒有 q：有輸入框與提示，不列任何活動', function *() {
    const res = yield page('/search')
    expect(res.status).to.equal(200)
    const h = appHtml(res.text)
    expect(h).to.contain('id="search-page-input"')
    expect(h).to.contain('輸入關鍵字，搜尋活動名稱、內容、地點或主辦教會')
    expect(h).to.not.contain('長期公告甲')
    expect(h).to.not.contain('找不到符合的活動')
  })

  it('/search?q= 找不到：顯示「找不到符合的活動」與回首頁、活動月曆連結', function *() {
    const h = appHtml((yield page('/search?q=' + encodeURIComponent('完全不存在的關鍵字'))).text)
    expect(h).to.contain('找不到符合的活動')
    expect(h).to.match(/href="\/home"[^>]*>(<[^>]+>)*回首頁/)
    expect(h).to.match(/href="\/w\/cal"[^>]*>(<[^>]+>)*看活動月曆/)
  })

  it('/search?q= 帶 HTML／引號：輸入框與標題都跳脫，整頁沒有原樣的 <script>', function *() {
    const evil = '"><script>alert(1)</script>'
    const res = yield page('/search?q=' + encodeURIComponent(evil))
    expect(res.status).to.equal(200)
    expect(res.text).to.not.contain('<script>alert(1)</script>')
    expect(res.text).to.not.contain('"><script>')
    const h = appHtml(res.text)
    expect(h).to.contain('value="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"')
    expect(h).to.contain('找不到符合的活動')
  })

  it('/search?q=%：不會列出全部活動', function *() {
    const h = appHtml((yield page('/search?q=%25')).text)
    expect(h).to.not.contain('長期公告甲')
    expect(h).to.not.contain('跨年禱告會搜尋頁測試')
    expect(h).to.contain('找不到符合的活動')
  })
})

import React from 'react'
import { renderToString } from 'react-dom/server'
import { Router, RoutingContext, match } from 'react-router'
import { createMemoryHistory } from 'history'
import { createStore, combineReducers, applyMiddleware } from 'redux'
import thunk from 'redux-thunk'
import reduxPromise from 'shared/utils/promiseMiddleware'
import * as reducers from 'shared/reducers'
import { Provider } from 'react-redux'
import routes from 'shared/routes'
import fs from 'fs'
import path from 'path'
import nunjucks from 'nunjucks'
import Helmet from 'react-helmet'
import * as AuthActions from 'shared/actions/AuthActions'
import * as LocaleActions from 'shared/actions/LocaleActions'
import url from 'url'
import AppContainer from 'shared/components/AppContainer'
import route from 'koa-route'
import co from 'co'
import { publicUrl as r2PublicUrl } from 'src/server/r2'
import { resolveUploadPath, uploadKeyOf } from 'src/server/uploadPath'
import { siteVersion } from 'src/server/version'
import { pageSeo, buildSitemaps, llmsTxt, decodeEntities, jsonLdString, normalizedPath } from 'src/server/seo'
import { loadPublicForSitemap, loadUpcomingForLlms } from 'src/server/db/dao/posts/postsProvider'
import ReduxUniversalResolver from 'shared/utils/redux-universal-resolver'
import { TranslatorInit } from './translator-helper'

nunjucks.configure('views', {
  autoescape: true,
})

// thunkify stat
function stat(file) {
  return function(done) {
    fs.stat(file, done)
  }
}

// sitemap 每次從資料庫產、存一小時（原本要人手動打 /sitemap/:key 才會產檔，正式站一直 404）
// 12/22 起 /sitemap.xml 是索引（sitemapindex），活動分檔在 /sitemap-events-N.xml（單檔 5 萬上限，12/21 已 49,986）
const SITEMAP_TTL = 60 * 60 * 1000
let sitemapCache = { maps: null, at: 0 }
let llmsCache = { text: null, at: 0 }
export function resetSitemapCache () {
  sitemapCache = { maps: null, at: 0 }
  llmsCache = { text: null, at: 0 }
}

// 產好（或拿快取）的 sitemap；資料庫讀不到而且沒有舊的 → null
// 同時間只建一次：爬蟲同時抓索引＋各分檔時共用同一次查詢（小雙 12/22：6 萬筆同步建檔約 1.6 秒）
let sitemapInflight = null
let sitemapBuilds = 0
export function sitemapBuildCount () { return sitemapBuilds }

// SSR 狀態塞進 <script>：活動標題／內文是會員輸入的，直接 JSON.stringify 會被
// </script><script>… 提早結束標籤（stored XSS）。跳脫 < > & U+2028 U+2029
// （跟 JSON-LD 共用 jsonLdString），輸出仍是合法 JS／JSON，前端 hydration 不受影響
export function serverStateScript (state) {
  return renderToString(
    <script
      dangerouslySetInnerHTML={{
        __html: `window.STATE_FROM_SERVER=${jsonLdString(state)};`
      }}
    />
  )
}

function* sitemaps () {
  if (!sitemapCache.maps || Date.now() - sitemapCache.at > SITEMAP_TTL) {
    if (!sitemapInflight) {
      sitemapInflight = co(loadPublicForSitemap)
        .then((posts) => {
          sitemapBuilds++
          sitemapCache = { maps: buildSitemaps(posts), at: Date.now() }
        })
        .catch(() => {
          // 資料庫一時讀不到、或建檔出錯：有舊的就給舊的，沒有才 503（不要回空的 sitemap）
        })
        .then(() => { sitemapInflight = null })
    }
    yield sitemapInflight
  }
  return sitemapCache.maps
}

const SITEMAP_PATH = /^\/(sitemap\.xml|sitemap-pages\.xml|sitemap-events-\d{1,6}\.xml)$/

export default function(app) {
  app.use(function* (next) {
    const m = this.method === 'GET' || this.method === 'HEAD' ? SITEMAP_PATH.exec(this.path) : null
    if (!m) {
      yield next
      return
    }
    const maps = yield* sitemaps()
    if (!maps) {
      this.status = 503
      this.body = 'sitemap unavailable'
      return
    }
    const xml = m[1] === 'sitemap.xml' ? maps.index : maps.files[m[1]]
    if (!xml) {
      this.status = 404
      this.body = 'not found'
      return
    }
    this.type = 'application/xml; charset=utf-8'
    this.set('Cache-Control', 'public, max-age=3600')
    this.body = xml
  })

  // /llms.txt：給 AI 爬蟲的站台說明（純文字 Markdown）；原本落到 SPA 回首頁 HTML（200 軟 404）
  app.use(
    route.get('/llms.txt', function*() {
      if (!llmsCache.text || Date.now() - llmsCache.at > SITEMAP_TTL) {
        let upcoming = []
        try {
          upcoming = yield loadUpcomingForLlms(100)
        } catch (err) {
          // 讀不到近期活動也照樣給站台說明（不列活動）；有舊的就用舊的
          if (llmsCache.text) upcoming = null
        }
        if (upcoming) llmsCache = { text: llmsTxt(upcoming), at: Date.now() }
      }
      this.type = 'text/plain; charset=utf-8'
      this.set('Cache-Control', 'public, max-age=3600')
      this.body = llmsCache.text
    })
  )

  app.use(
    route.get('/robots.txt', function*(ctx, next) {
      try {
        const location = './robots.txt'
        const fstat = yield stat(location)
        if (fstat.isFile()) {
          this.type = path.extname(location)
          this.body = fs.createReadStream(location)
        }
      } catch (err) {
        this.status = 404
        this.body = '404'
      }
    })
  )

  app.use(
    route.get('/uploads/*', function*(ctx, next) {
      // 只在上傳目錄裡找檔；路徑整理後跑到外面（含上一層片段）直接 404，也不轉 R2
      const location = resolveUploadPath(this.path)
      if (!location) {
        this.status = 404
        this.body = '404'
        return
      }
      try {
        const fstat = yield stat(location)
        if (fstat.isFile()) {
          this.type = path.extname(location)
          this.body = fs.createReadStream(location)
        }
      } catch (err) {
        // 本機沒有（已搬到 R2）→ 302 到公開網址；沒設定照舊 404
        const to = r2PublicUrl(uploadKeyOf(location))
        if (to) {
          this.redirect(to)
          return
        }
        this.status = 404
        this.body = '404'
      }
    })
  )

  app.use(function*() {
    // GSC 重複網頁：/home → /、大寫路由字 → 小寫，用 301 讓搜尋引擎只記一個網址（query 原樣帶著）
    if (this.method === 'GET' || this.method === 'HEAD') {
      const to = normalizedPath(this.path)
      if (to) {
        this.status = 301
        this.redirect(to + (this.search || ''))
        return
      }
    }
    let isCashed = this.cashed ? yield* this.cashed() : false
    if (!isCashed) {
      const reducer = combineReducers(reducers)
      const enhancer = applyMiddleware(thunk, reduxPromise)(createStore)
      const store = enhancer(reducer)
      const resolver = new ReduxUniversalResolver()
      store.resolver = resolver
      store.protocol = this.protocol
      store.host = this.host
      store.query = this.query

      const history = createMemoryHistory()
      const location = history.createLocation(this.url)

      // save session token to store
      if (this.session.token && this.session.token !== null) {
        store.dispatch(AuthActions.sync(this.session.token))
      }

      const { translator, lang } = TranslatorInit(this.getLocaleFromHeader())
      store.dispatch(LocaleActions.sync(lang || 'zh-hant-tw'))

      let appString
      let assets
      let head
      let siteUrl
      let pageUrl
      const { error, redirectLocation, renderProps } = yield new Promise(
        resolve => {
          match(
            { routes: routes(store), location },
            (_error, _redirectLocation, _renderProps) => {
              resolve({
                error: _error,
                redirectLocation: _redirectLocation,
                renderProps: _renderProps,
              })
            }
          )
        }
      )

      if (redirectLocation) {
        this.redirect(redirectLocation.pathname + redirectLocation.search)
        return
      } else if (error) {
        this.redirect('/')
        return
      } else if (renderProps === null) {
        this.redirect('/')
        return
      }

      const elements = (
        <AppContainer translator={translator}>
          {() => (
            <Provider store={store}>
              <RoutingContext {...renderProps} />
            </Provider>
          )}
        </AppContainer>
      )

      renderToString(elements) // need this line to collect data
      yield resolver.dispatch(store)
      appString = renderToString(elements)
      head = Helmet.rewind()

      const env = process.env.NODE_ENV
      if (env === 'development') {
        assets = fs.readFileSync(
          path.resolve(__dirname, '../../storage/webpack-stats.json')
        )
        assets = JSON.parse(assets)
      } else {
        assets = require('storage/webpack-stats.json')
      }

      const serverState = serverStateScript(store.getState())

      siteUrl = 'https://' + this.host
      pageUrl = this.href.replace(/^http/, 'https')
      pageUrl = location.pathname === '/sync/token' ? siteUrl : pageUrl

      // B3：落到 <Route path="*">（NotFound）的網址＝沒定義的路徑 → 404（原本 200 軟 404）
      const routeNotFound = !!(renderProps.routes || []).some((r) => r && r.path === '*')
      const seo = pageSeo(location.pathname, store.getState(), { routeNotFound })

      // react-helmet 1.x 的 title 是數字實體（&#x6D3B;…）→ 還原成 UTF-8 原字，樣板 autoescape 再跳脫一次
      const pageTitle = decodeEntities(head && head.title)   // /admin、/e/ 這類頁沒有 Helmet：head 是 undefined（1.5.0 12/23 上線回滾）

      this.body = nunjucks.render('index.html', {
        seo,
        pageTitle,
        appString,
        assets,
        siteUrl,
        pageUrl,
        head,
        env: process.env,
        stateFromServer: serverState,
        siteVersion: siteVersion(),
      })
      if (seo.status) this.status = seo.status
      // 一時故障：請爬蟲 10 分鐘後再來，別一直回頭重抓（小布 12/23 審 1.5.1 建議）
      if (seo.status === 503) this.set('Retry-After', '600')

      resolver.clear()
    }
  })
}

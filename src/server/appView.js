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
import { publicUrl as r2PublicUrl } from 'src/server/r2'
import { siteVersion } from 'src/server/version'
import { pageSeo, sitemapXml } from 'src/server/seo'
import { loadPublicForSitemap } from 'src/server/db/dao/posts/postsProvider'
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

// sitemap.xml 每次從資料庫產、存一小時（原本要人手動打 /sitemap/:key 才會產檔，正式站一直 404）
const SITEMAP_TTL = 60 * 60 * 1000
let sitemapCache = { xml: null, at: 0 }
export function resetSitemapCache () { sitemapCache = { xml: null, at: 0 } }

export default function(app) {
  app.use(
    route.get('/sitemap.xml', function*() {
      if (!sitemapCache.xml || Date.now() - sitemapCache.at > SITEMAP_TTL) {
        try {
          const posts = yield loadPublicForSitemap()
          sitemapCache = { xml: sitemapXml(posts), at: Date.now() }
        } catch (err) {
          // 資料庫一時讀不到：有舊的就給舊的，沒有才 503（不要回空的 sitemap）
          if (!sitemapCache.xml) {
            this.status = 503
            this.body = 'sitemap unavailable'
            return
          }
        }
      }
      this.type = 'application/xml; charset=utf-8'
      this.set('Cache-Control', 'public, max-age=3600')
      this.body = sitemapCache.xml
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
      let location = path.join(__dirname, '../../', this.path)
      try {
        const fstat = yield stat(location)
        if (fstat.isFile()) {
          this.type = path.extname(location)
          this.body = fs.createReadStream(location)
        }
      } catch (err) {
        // 本機沒有（已搬到 R2）→ 302 到公開網址；沒設定照舊 404
        const to = r2PublicUrl(this.path.replace(/^\/uploads\//, ''))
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

      const serverState = renderToString(
        <script
          dangerouslySetInnerHTML={{
            __html: `window.STATE_FROM_SERVER=${JSON.stringify(
              store.getState()
            )};`,
          }}
        />
      )

      siteUrl = 'https://' + this.host
      pageUrl = this.href.replace(/^http/, 'https')
      pageUrl = location.pathname === '/sync/token' ? siteUrl : pageUrl

      const seo = pageSeo(location.pathname, store.getState())

      this.body = nunjucks.render('index.html', {
        seo,
        appString,
        assets,
        siteUrl,
        pageUrl,
        head,
        env: process.env,
        stateFromServer: serverState,
        siteVersion: siteVersion(),
      })

      resolver.clear()
    }
  })
}

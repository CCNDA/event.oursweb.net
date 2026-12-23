import passport from 'koa-passport'
import db from 'src/server/db'
import co from 'co'
import config from 'config'
import debug from 'debug'

const JwtStrategy = require('passport-jwt').Strategy
const User = db.users
const Admin = db.admins

const opts = {}
opts.secretOrKey = config.jwt.SECRET_OR_KEY
opts.algorithm = config.jwt.OPTIONS.ALG
opts.expiresIn = config.jwt.OPTIONS.EXP
opts.issuer = config.jwt.OPTIONS.ISS
opts.audience = config.jwt.OPTIONS.AUD

const strategy = new JwtStrategy(opts, function (payload, done) {
  co(function* () {
    try {
      let user
      if (!!payload.isAdmin) {
        user = yield Admin.loadByEmail(payload.email)
      } else {
        user = yield User.loadByEmail(payload.email)
      }

      if (!user) {
        throw new Error('no user')
      }
      // 會員被後台停用（status 不是 0）時，手上的 token 也不能再用（2026-12-24）
      if (!payload.isAdmin && +user.status !== 0) {
        return false
      }
      return user
    } catch (err) {
      throw new Error(err)
    }
  })
  .then(function (user) {
    if (!user) return done(null, false, payload)
    return done(null, user, payload)
  })
  .catch(function (err) {
    return done(err, null, payload)
  })
})

// 2026-12-11：完全沒帶 token（沒有 Authorization 標頭、body 也沒有 auth_token）時直接 fail＝沒登入。
// passport-jwt 1.2.1 這時會改去讀網址參數，對 url.parse 的 query（沒有原型的物件）呼叫 hasOwnProperty 而丟例外，
// 整個請求變 500（12/04 起 log 就有）。fail 之後各守門照原本「沒有 user」那條走：後台 401；
// admins 表還是空的第一次安裝時 rest-auth-loose 照樣放行。網址參數帶 token 本來就一定當掉，所以沒有人在用。
// 標頭要是「JWT <token>」才算帶了（大小寫照 passport-jwt：scheme 用 === 比，「Bearer xxx」「jwt xxx」都拿不到 token、
// 一樣會掉進網址參數那條當掉）。小布 12/11 審 PR #9 抓到 Bearer 這個漏網情況。
const authenticate = strategy.authenticate
strategy.authenticate = function (req, options) {
  const hasHeader = !!(req.headers && /^JWT\s+\S/.test(req.headers.authorization || ''))
  const hasBody = !!(req.body && req.body.auth_token)
  if (!hasHeader && !hasBody) {
    return this.fail(new Error('No auth token'))
  }
  return authenticate.call(this, req, options)
}

export default passport.use(strategy)

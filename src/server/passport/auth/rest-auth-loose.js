import passport from 'koa-passport'
import db from 'src/server/db'

const config = require('config').admin
const Admin = db.admins

// 管理者列表／新增管理者用的守門。
// admins 表還是空的（第一次安裝）時放行，讓預設帳號建立第一位管理者；
// 只要已經有管理者，就跟 rest-auth-admin.js 一樣：token 一定要是管理者登入發的、而且沒被停權。
// （2026-12-03：原本這裡只檢查「token 有效」，一般會員的 token 也能列出、新增管理者。）
export default function *(next) {
  const ctx = this
  yield* passport.authenticate(
    'jwt',
    { session: false },
    function *(err, user, info) {
      const count = yield Admin.count()
      if (count === 0) {
        ctx.user = {
          id: 0,
          email: config.defaultEmail
        }
        yield next
      } else {
        const isAdmin = !!info && info.isAdmin === true
        const active = !!user && Number(user.status) === 0
        if (err || !user || !isAdmin || !active) {
          ctx.status = 401
          ctx.body = {}
        } else {
          ctx.user = user
          ctx.info = info
          yield next
        }
      }
    }).call(this, next)
}

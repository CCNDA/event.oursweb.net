import passport from 'koa-passport'

// 後台 API（/api/admin/v1/*）專用的守門：token 一定要是「管理者登入」發的。
//
// 2026-12-03：原本後台各支用的是 rest-auth.js，只檢查「token 有效、找得到這個人」。
// 但一般會員登入（/api/v1/login、台灣聖經網登入）拿到的 token 也會通過那個檢查
// （passport/local-jwt.js 在 payload 沒有 isAdmin 時改去 users 表找人），
// 所以任何註冊會員都能呼叫後台 API：看所有會員、新增管理者。
//
// payload.isAdmin 只有 /api/admin/v1/login（用 admins 表的帳密）成功時才會簽進 token，
// token 有簽章，會員自己改不了。這裡另外要求找到的那位管理者沒有被停權（status 0）。
export default function *(next) {
  const ctx = this
  yield* passport.authenticate(
    'jwt',
    { session: false },
    function *(err, user, info) {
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
    }).call(this, next)
}

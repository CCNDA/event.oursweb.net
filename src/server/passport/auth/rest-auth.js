import passport from 'koa-passport'

// 一般 API（/api/v1/*）的守門。
// 2026-12-18：管理者 token（payload.isAdmin，只有 /api/admin/v1/login 成功才會簽）一律不收、回 401。
// 原因：local-jwt 遇到 isAdmin 會去 admins 表找人，this.user 變成 admins 那一筆，
// 後面各支 API 用 this.user.id 比對「是不是本人」時，會把「管理者 id 3」當成「會員 id 3」，
// 管理者就能改會員 id 3 的文章與資料（小布 12/3 審 1221112861188148 時提出）。
// 後台畫面只打 /api/admin/v1/* 和 /auth/token/verify，不打一般 API，所以擋掉不影響後台。
export default function *(next) {
  const ctx = this
  yield* passport.authenticate(
    'jwt',
    { session: false },
    function *(err, user, info) {
      if (err || !user || (info && info.isAdmin)) {
        ctx.status = 401
        ctx.body = {}
      } else {
        ctx.user = user
        ctx.info = info
        yield next
      }
    }).call(this, next)
}

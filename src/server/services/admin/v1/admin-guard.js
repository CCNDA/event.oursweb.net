import db from 'src/server/db'

const User = db.admins

// 停用／刪除前的檢查（2026-12-07，票「活動網後台：可以指定／取消管理者，不必上主機」）：
// 不能停用或刪除自己；做完之後至少要剩一位能登入的管理者（status 0），
// 不然就又只能上主機改資料庫。回傳 null 表示可以做，否則回傳原因。
export default function *checkRemoval (actor, targets) {
  const actorId = actor ? Number(actor.id) : 0
  if (actorId && targets.some(t => Number(t.id) === actorId)) {
    return '不能停用或刪除自己'
  }
  const activeTargets = targets.filter(t => Number(t.status) === 0).length
  if (activeTargets > 0) {
    const active = yield User.countActive()
    if (active - activeTargets < 1) {
      return '至少要留一位能登入的管理者'
    }
  }
  return null
}

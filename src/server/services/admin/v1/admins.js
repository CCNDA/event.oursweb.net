import Resource from 'koa-resource-router'
import validate from 'parameter'
import parse from 'co-body'
import hashids from 'src/shared/utils/hashids-plus'
import RestAuth from 'src/server/passport/auth/rest-auth-admin' // 後台一律要管理者的 token（2026-12-03）
import RestAuthLoose from 'src/server/passport/auth/rest-auth-loose'
import db from 'src/server/db'
import models from 'src/server/db/models'
import queryType from 'query-types'
import checkRemoval from './admin-guard'

const User = db.admins

function reject (ctx, status, message) {
  ctx.type = 'json'
  ctx.status = status
  ctx.body = { errors: [ { message } ] }
}

// 內部錯誤只記類別與代碼，不記 message（Sequelize 的 message 可能帶 SQL 與欄位值）（2026-12-18，票 1221545457963170）
function logInternal (tag, action, err) {
  const name = err && err.name ? err.name : 'Error'
  const code = err && (err.parent || err.original) ? (err.parent || err.original).code : undefined
  console.error(`[${tag}] ${new Date().toISOString()} ${action}: ${name}${code ? ' ' + code : ''}`)
}

// 重複 Email 是使用者可修正的錯，回固定提示；其他例外一律固定訊息
function isUniqueError (err) {
  return !!err && err.name === 'SequelizeUniqueConstraintError'
}

// 管理者異動紀錄：寫進程式紀錄（pm2 log），不含密碼
function audit (actor, action, targets) {
  const who = actor && actor.email ? actor.email : '(未登入)'
  const list = targets.map(t => t.email).join(', ')
  console.info(`[admin-audit] ${new Date().toISOString()} ${who} ${action} ${list}`)
}

export default new Resource('admins', {
  // GET /admins
  index: [ RestAuthLoose, function *(next) {
    const body = queryType.parseObject(this.request.query)
    const rule = {
      offset: { type: 'number', required: false },
      limit: { type: 'number', required: false },
      status: { type: 'number', required: false }
    }
    const errors = validate(rule, body)
    if (errors) {
      this.type = 'json'
      this.status = 200
      this.body = { errors: errors }
      return
    }

    const { offset, limit, keyword, status } = body

    let data
    if (!!keyword) {
      data = yield User.searchWithCount(offset, limit, keyword, status)
    } else {
      data = yield User.listAllWithCount(offset, limit, status)
    }

    this.body = hashids.encodeJson(data)
  }],
  // POST /users
  create: [ RestAuthLoose, function *(next) {
    const body = this.request.body

    if (!body.email) {
      const rule = {
        blocked: {
          type: 'array',
          itemType: 'string',
          rule: { type: 'string', allowEmpty: false }
        },
        type: { type: 'string' }
      }
      const errors = validate(rule, body)

      if (errors) {
        this.type = 'json'
        this.status = 200
        this.body = errors
        return
      }

      // updateAll
      // 2026-12-07：原本 each + co 不等結果、錯誤也吞掉，伺服器也不擋「停用自己／停用到沒有管理者」
      // （只有畫面擋自己）。改成先全部檢查過才動，整批包在一個交易裡：
      // 中途失敗就全部復原、回 500 並記錯誤；成功才逐筆記稽核。
      const toBlock = body.type === 'blocked'
      const targets = []
      for (const hid of body.blocked) {
        const target = yield User.load(hid)
        if (!target) {
          reject(this, 404, '找不到這位管理者')
          return
        }
        targets.push(target)
      }

      if (toBlock) {
        const refused = yield* checkRemoval(this.user, targets)
        if (refused) {
          reject(this, 403, refused)
          return
        }
      }

      const transaction = yield models.sequelize.transaction()
      try {
        for (const target of targets) {
          yield User.update(hashids.encode(target.id), { status: toBlock ? 1 : 0 }, { transaction })
        }
        yield transaction.commit()
      } catch (err) {
        logInternal('admin-audit-error', `${toBlock ? '停用' : '恢復'}失敗、復原交易`, err)
        // 2026-12-19 大沈審查附註（票 1221545457963170）：復原本身失敗時，不能再告訴使用者「已全部復原」
        let rolledBack = true
        try {
          yield transaction.rollback()
        } catch (rollbackErr) {
          rolledBack = false
          logInternal('admin-audit-error', '復原交易也失敗', rollbackErr)
        }
        reject(this, 500, rolledBack
          ? '停用／恢復失敗，已全部復原，請重試'
          : '停用／恢復失敗，復原也沒有完成，請重新整理清單確認每位管理者的狀態')
        return
      }
      for (const target of targets) {
        audit(this.user, toBlock ? '停用' : '恢復', [ target ])
      }

      this.type = 'json'
      this.status = 201
      this.body = { done: true }
    } else {
      const rule = {
        email: { type: 'email', required: true, allowEmpty: false },
        password: { type: 'password', required: true, allowEmpty: false }
      }
      const errors = validate(rule, body)

      if (errors) {
        this.type = 'json'
        this.status = 200
        this.body = errors
        return
      }

      // save
      try {
        const user = yield User.create(body)
        audit(this.user, '新增', [ user ])
        this.type = 'json'
        this.status = 201
        this.body = hashids.encodeJson(user)
      } catch (err) {
        // 原本 this.body = err（200），原始例外會進網路回應（2026-12-18 大沈審查，票 1221545457963170）
        logInternal('admin-create-error', '新增管理者失敗', err)
        if (isUniqueError(err)) {
          reject(this, 409, '這個 Email 已經有管理者使用')
        } else {
          reject(this, 500, '新增失敗，請稍後再試')
        }
      }
    }
  }],
  // GET /admins/:admin
  show: [ RestAuth, function *(next) {
    try {
      if (hashids.decode(this.params.admin) !== +this.user.id) {
        reject(this, 404, '找不到這位管理者')
        return
      }

      const user = yield User.load(this.params.admin)

      this.type = 'json'
      this.status = 200
      this.body = hashids.encodeJson(user)
    } catch (err) {
      // 原本 404＋this.body = err（2026-12-18 大沈審查，票 1221545457963170）
      logInternal('admin-show-error', '讀取管理者失敗', err)
      reject(this, 500, '讀取失敗，請稍後再試')
    }
  }],
  // GET /users/:user/edit
  edit: function *(next) {
    this.body = 'users'
  },
  // PUT /users/:user
  update: [ RestAuth, function *(next) {
    const body = this.request.body
    // 改密碼只能走 password 欄位（會雜湊）；直接帶 passwd 會原樣寫進資料庫，先拿掉（2026-12-07 小布審查）
    delete body.passwd

    const rule = {
      name: { type: 'string', required: false, allowEmpty: true },
      password: { type: 'password', required: false, allowEmpty: false },
      status: { type: 'number', required: false, allowEmpty: true }
    }
    const errors = validate(rule, body)
    if (errors) {
      this.type = 'json'
      this.status = 200
      this.body = errors
      return
    }

    try {
      const target = yield User.load(this.params.admin)
      if (!target) {
        reject(this, 404, '找不到這位管理者')
        return
      }

      // 用 PUT 改 status 停用，跟清單上的「停用」一樣要擋（2026-12-07）
      const blocking = body.status !== undefined && body.status !== null && Number(body.status) !== 0
      if (blocking && Number(target.status) === 0) {
        const refused = yield* checkRemoval(this.user, [ target ])
        if (refused) {
          reject(this, 403, refused)
          return
        }
      }

      const user = yield User.update(this.params.admin, body)
      const changed = []
      if (body.password) changed.push('改密碼')
      if (body.status !== undefined && body.status !== null) changed.push(blocking ? '停用' : '恢復')
      if (body.name !== undefined) changed.push('改名稱')
      audit(this.user, changed.join('、') || '更新', [ target ])
      this.type = 'json'
      this.status = 201
      this.body = hashids.encodeJson(user)
    } catch (err) {
      // 原本 404＋this.body = err（2026-12-18 大沈審查，票 1221545457963170）
      logInternal('admin-update-error', '更新管理者失敗', err)
      if (isUniqueError(err)) {
        reject(this, 409, '這個 Email 已經有管理者使用')
      } else {
        reject(this, 500, '更新失敗，請稍後再試')
      }
    }
  }],
  // DELETE /users/:user
  // 2026-12-07：伺服器端擋「刪自己」與「刪到沒有能登入的管理者」（原本只有畫面擋；
  // 原本的 id 檢查是拿同一個參數載入再比對，永遠相等，等於沒檢查）
  destroy: [ RestAuth, function *(next) {
    try {
      const body = yield User.load(this.params.admin)
      if (!body) {
        reject(this, 404, '找不到這位管理者')
        return
      }

      const refused = yield* checkRemoval(this.user, [ body ])
      if (refused) {
        reject(this, 403, refused)
        return
      }

      const user = yield User.destroy(this.params.admin)
      audit(this.user, '刪除', [ body ])
      this.type = 'json'
      this.status = 200
      this.body = hashids.encodeJson(user)
    } catch (err) {
      // 原本 this.body = err，Sequelize 原始錯誤（含 SQL）會進網路回應；
      // 改成固定文字，原錯誤只留在程式紀錄（pm2 log）（2026-12-18，票 1221545457963170）
      logInternal('admin-destroy-error', '刪除管理者失敗', err)
      reject(this, 500, '刪除失敗，請稍後再試')
    }
  }]
})

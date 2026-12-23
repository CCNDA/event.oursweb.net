import co from 'co'
import conifg from 'config'
import db from 'src/server/db'
import { isEmpty } from 'lodash'
import request from 'superagent'

const User = db.users

// 直接打 apex：www 會 301，superagent 跟 301 時會把 POST 改成 GET、內容丟掉
export const TWB_LOGIN_URL = 'https://taiwanbible.com/web/api/login.jsp'

export function twbAuth ({ email, password }) {
  return new Promise((resolve, reject) => {
    // 照常驗對方憑證（不再全域關閉 TLS 驗證）；帳密放 POST 內容，不放網址
    request
      .post(TWB_LOGIN_URL)
      .type('form')
      .set('Accept', 'json')
      .send({ email: email, password: password, accessID: conifg.twb.ACCESS_ID })
      .end(function (err, res) {
        if (!err && res.body) {
          const user = res.body
          if (!user.status) user.status = 0
          if (user.status === 1) {
            resolve({ email: user.email })
          } else if (user.status === -1 || isEmpty(conifg.twb.ACCESS_ID)) {
            reject('credentials were missing or incorrect')
          } else {
            reject('auth failed')
          }
        } else {
          reject(err)
        }
      })
  })
}

export function twbBindUser ({ email }) {
  return new Promise((resolve, reject) => {
    co(function *() {
      let user

      try {
        if (!isEmpty(email) && email !== 'null') {
          user = yield User.loadByEmail(email)
          if (user.status > 0) {
            throw new Error('user blocked')
          }

          if (!user) {
            try {
              user = yield User.create(profile)
            } catch (err) {
              if (err.name === 'SequelizeUniqueConstraintError') {
                return yield User.recreate(profile)
              } else {
                throw err
              }
            }
          }
        }

        if (!user) {
          throw new Error('no user')
        } else {
          return user
        }
      } catch (err) {
        throw err
      }
    })
    .then(function (user) {
      resolve(user)
    })
    .catch(function (err) {
      reject(err)
    })
  })
}

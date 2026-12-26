import { pick } from 'lodash'
import hashids from 'src/shared/utils/hashids-plus'

// 會員 API 回給會員本人的欄位白名單（2026-12-26）。
// 不靠 model 的 toJSON：User.load 用 raw: true 拿到的是一般物件，沒有 toJSON，會把 passwd 雜湊、status 原樣帶出去。
// 要多回一個欄位就加進這裡，並更新 tests/user-response-whitelist-test.js。
export const USER_PUBLIC_FIELDS = ['id', 'email', 'name', 'createdAt', 'updatedAt']

export default function publicUser (user) {
  if (!user) return {}
  const plain = typeof user.get === 'function' ? user.get({ plain: true }) : user
  return hashids.encodeJson(pick(plain, USER_PUBLIC_FIELDS))
}

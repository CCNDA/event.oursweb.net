import models from 'src/server/db/models'
import hashids from 'src/shared/utils/hashids-plus'
import moment from 'moment'
import {
  sortByOrder,
  uniq,
  pluck,
  range,
  compact,
  reduce,
  isEmpty,
  isFinite
} from 'lodash'
const { Op, where, col, literal } = require('sequelize')
import { normalizeQuery, escapeLike, LIKE_ESCAPE_CHAR } from 'src/shared/utils/search-query'

const Post = models.posts
const User = models.users
const UserInfo = models.usersInfo

// 台北今天 0 點（UTC+8，沒有日光節約）的 Date
function taipeiMidnight (now) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 8 * 3600 * 1000 +
    (now.getUTCHours() >= 16 ? 24 * 3600 * 1000 : 0))
}

exports.create = function *(post) {
  const fillable = [
    'uid',
    'type',
    'prop',
    'startDate',
    'endDate',
    'openDate',
    'closeDate',
    'dateType',
    'title',
    'content',
    'file',
    'lat',
    'lng',
    'place',
    'url',
    'status',
    'ocname',
    'cid',
    'country',
    'city',
    'zipcode',
    'address'
  ]

  return yield Post.create(post, { fields: fillable })
}

exports.load = function *(hid) {
  const id = +hashids.decode(hid)
  // 只收正的安全整數：超長 hid 解出超過 2^53 或帶小數的 id，Postgres 查詢會拋錯 → 403 → 頁面 503（應該 404）
  // posts.id 是 BIGINT；JS 超過 Number.MAX_SAFE_INTEGER 已經不精確，正式站 id 遠小於此（Asana 1221789997044168）
  if (!Number.isSafeInteger(id) || id <= 0) return {}

  return yield Post.findOne({
    where: { id: id, status: 0 },
    include: [{
      model: User,
      attributes: ['name'],
      required: true,
      include: [{
        model: UserInfo,
        // url：活動頁 JSON-LD organizer.url（主辦單位就是會員資料的機構、又沒有名錄 cid 時用；GSC 12/25）
        attributes: ['ocname', 'cid', 'url'],
        required: false
      }]
    }],
    raw: true
  })
}

/* eslint-disable camelcase */
exports.list = function* (offset = 0, limit = 20, mode = 'default', now) {
  if (mode === 'rss') {
    return yield Post.findAll({
      offset,
      limit,
      order: [['id', 'DESC']],
      where: {
        status: 0
      },
      raw: true
    });
  } else {
    // /w/today（WallHandler 的 overviewList）與 GET /api/v1/posts 不帶參數時：還沒結束的活動，照日期排（todayListOrder）
    const today = taipeiMidnight(now || new Date())
    return yield Post.findAll({
      offset,
      limit,
      order: exports.todayListOrder(now),
      where: {
        end_date: {
          [Op.gte]: today
        },
        status: 0
      },
      raw: true
    });
  }
}

// /w/today 的排序（台北日期）：
//   第 0 組：今天進行中（開始 <= 今天 <= 結束），而且是 30 天內才開始的：開始日近的在前（今天開始的最上面）
//   第 1 組：還沒開始的：開始日近的在前
//   第 2 組：今天進行中、但開始超過 30 天的長期刊登（例如 2017～2037 的常態公告）：排在最後，免得佔住最上面
//   同組同日再照結束日、id 排，分頁（offset）才穩定
// 只用 CASE 與比較運算，Postgres（正式站）與 SQLite（測試）都能跑
exports.TODAY_LONG_RUNNING_DAYS = 30
exports.todayListOrder = function (now) {
  const DAY = 24 * 3600 * 1000
  const today = taipeiMidnight(now || new Date())
  const esc = (d) => models.sequelize.escape(d)
  const tomorrow = esc(new Date(today.getTime() + DAY))
  const longAgo = esc(new Date(today.getTime() - exports.TODAY_LONG_RUNNING_DAYS * DAY))
  return [
    [literal(`CASE WHEN start_date >= ${tomorrow} THEN 1 WHEN start_date < ${longAgo} THEN 2 ELSE 0 END`), 'ASC'],
    [literal(`CASE WHEN start_date >= ${tomorrow} THEN NULL ELSE start_date END`), 'DESC'],
    ['start_date', 'ASC'],
    ['end_date', 'ASC'],
    ['id', 'ASC']
  ]
}

/* eslint-disable camelcase */
exports.listAllWithCount = function *(offset=0, limit=20, status=0) {
  return yield Post.findAndCountAll({
    offset: offset,
    limit: limit,
    order: [[ 'created_at', 'DESC' ]],
    where: {
      status: +status
    },
    attributes: ['id', 'title', 'created_at', 'status'],
    include: [{
      model: User,
      attributes: ['email'],
      required: true
    }],
    raw: true
  })
}

/* eslint-disable camelcase */
exports.listWithCprop = function *(cprop, offset=0, limit=20, nocontent=false) {
  if (!isFinite(+cprop)) return []
  if (nocontent) {
    return yield Post.findAll({
      offset: offset,
      limit: limit,
      order: [[ 'start_date', 'DESC' ]],
      attributes: ['id', 'title', 'startDate', 'prop', 'type'],
      where: {
        prop: +cprop,
        status: 0
      },
      raw: true
    })
  } else {
    return yield Post.findAll({
      offset: offset,
      limit: limit,
      order: [[ 'start_date', 'DESC' ]],
      where: {
        prop: +cprop,
        status: 0
      },
      raw: true
    })
  }
}

// 首頁公告列表（type=1，HomeHandler 的 newsList）：只列還沒結束的，開始日近的在前
// - 還沒結束：結束日 >= 台北今天 0 點；沒有結束日（或結束日早於開始日）就看開始日
// - 排序鍵：max(開始日, 今天)，已開始的算今天；同鍵時先結束的在前，再照 id
// - 長期刊登（已開始＝開始時間已到、而且開始到結束超過 HOME_LONG_RUNNING_DAYS 天，例如跨年的常態公告）排在所有一般活動後面，
//   免得它們因為「已開始＝今天」一直佔住最上面；還沒開始的長期公告照開始日排
exports.HOME_LONG_RUNNING_DAYS = 30
exports.HOME_NEWS_TYPE = 1 // 首頁「活動公告」用的 type
const DAY_MS = 24 * 3600 * 1000

function toTime (v) {
  if (v === null || typeof v === 'undefined' || v === '') return NaN
  if (v instanceof Date) return v.getTime()
  const m = moment(v, ['YYYY-MM-DD HH:mm:ss.SSS Z', 'YYYY-MM-DD HH:mm:ss Z', moment.ISO_8601], true)
  return m.isValid() ? m.valueOf() : new Date(v).getTime()
}

exports.sortUpcoming = function (items, now) {
  const nowMs = (now || new Date()).getTime()
  const today = taipeiMidnight(new Date(nowMs)).getTime()
  const longMs = exports.HOME_LONG_RUNNING_DAYS * DAY_MS
  const rows = []
  ;(items || []).forEach((item) => {
    const start = toTime(item.startDate)
    if (!isFinite(start)) return
    const rawEnd = toTime(item.endDate)
    const end = isFinite(rawEnd) && rawEnd >= start ? rawEnd : start
    if (end < today) return
    // 「已開始」看開始時間是否已到（不是開始日是否早於今天）：當天開始的長期公告當天就排後面（大沈 12/28 審 616d34c）
    const long = start <= nowMs && end - start > longMs
    rows.push({ item, start, end, key: Math.max(start, today), tier: long ? 1 : 0 })
  })
  rows.sort((a, b) => (a.tier - b.tier) || (a.key - b.key) || (a.end - b.end) || (+a.item.id - +b.item.id))
  return rows.map((r) => r.item)
}

/* eslint-disable camelcase */
exports.listWithType = function *(type, offset=0, limit=20, now) {
  if (!type) return []
  if (!isFinite(+type)) return []

  // 「只列還沒結束的」只給首頁公告（type=1）；其他 type 照原本：含已結束、開始日新的在前（小鹿 1/2 審查）
  if (+type !== exports.HOME_NEWS_TYPE) {
    return yield Post.findAll({
      offset: offset,
      limit: limit,
      order: [[ 'start_date', 'DESC' ]],
      where: {
        type: +type,
        status: 0
      },
      raw: true
    })
  }

  // 同一個「現在」給篩選和排序用，跨午夜時兩邊才不會差一天（小雙 12/25 建議）
  const refNow = now || new Date()
  const midnight = taipeiMidnight(refNow)
  // 排序規則要用到「今天」，SQL 只先篩掉已結束的，排序與分頁在下面做（未結束的公告筆數不多）
  const items = yield Post.findAll({
    where: {
      type: +type,
      status: 0,
      [Op.or]: [
        { endDate: { [Op.gte]: midnight } },
        { startDate: { [Op.gte]: midnight } }
      ]
    },
    raw: true
  })
  const sorted = exports.sortUpcoming(items, refNow)
  const { start, count } = exports.pageWindow(offset, limit)
  return sorted.slice(start, start + count)
}

// offset／limit 夾限（API 只驗 type: number，負數會掉進 Array.slice 的負索引；小雙 12/25 建議）
// offset：非數字或負數 → 0；limit：沒傳或非數字 → 20、0 → 0 筆、負數 → 20
exports.pageWindow = function (offset, limit) {
  const o = Math.floor(+offset)
  const start = Number.isFinite(o) && o > 0 ? o : 0
  const l = Math.floor(+limit)
  let count = 20
  if (limit !== undefined && limit !== null && limit !== '' && Number.isFinite(l)) {
    if (l === 0) count = 0
    else if (l > 0) count = l
  }
  return { start, count }
}

exports.listWithUser = function *(offset=0, limit=20, uid) {
  if (!uid) return []
  if (!isFinite(+uid)) return []

  return yield Post.findAll({
    offset: offset,
    limit: limit,
    order: [[ 'id', 'DESC' ]],
    where: {
      uid: +uid,
      status: 0
    },
    raw: true
  })
}

/* eslint-disable camelcase */
exports.listWithOg = function *(offset=0, limit=20, cid) {
  if (!cid) return []
  if (!isFinite(+cid)) return []

  return yield Post.findAll({
    offset: offset,
    limit: limit,
    order: [[ 'start_date', 'DESC' ], [ 'id', 'DESC' ]],
    where: {
      cid: +cid,
      status: 0
    },
    raw: true
  })
}

/* eslint-disable camelcase */
exports.fetch = function* (offset = 0, limit = 20, start, end) {
  let _start = start;
  let _end = end;

  if (!_start) {
    _start = moment().startOf('day').valueOf();
  } else {
    _start = +_start;
  }

  if (!_end) {
    _end = moment(+_start).endOf('day').valueOf();
  } else {
    _end = +_end;
  }

  if (!isFinite(_start)) return [];
  if (!isFinite(_end)) return [];

  const items = yield Post.findAll({
    offset,
    limit,
    order: [['start_date', 'DESC']],
    where: {
      status: 0,
      [Op.or]: [
        {
          start_date: {
            [Op.between]: [
              new Date(moment(_start).startOf('day')),
              new Date(moment(_start).endOf('day'))
            ]
          }
        },
        {
          end_date: {
            [Op.between]: [
              new Date(moment(_end).startOf('day')),
              new Date(moment(_end).endOf('day'))
            ]
          }
        },
        {
          start_date: {
            [Op.lt]: new Date(moment(_start).startOf('day'))
          },
          end_date: {
            [Op.gt]: new Date(moment(_end).startOf('day'))
          }
        }
      ]
    },
    raw: true
  });

  return items;
}

exports.searchDateRange = function* (_start, _end, offset = 0, limit = 20) {
  const items = yield Post.findAll({
    offset,
    limit,
    order: [['start_date', 'DESC']],
    where: {
      status: 0,
      [Op.or]: [
        {
          start_date: {
            [Op.between]: [
              new Date(moment(_start).startOf('day')),
              new Date(moment(_start).endOf('day'))
            ]
          }
        },
        {
          end_date: {
            [Op.between]: [
              new Date(moment(_end).startOf('day')),
              new Date(moment(_end).endOf('day'))
            ]
          }
        },
        {
          start_date: {
            [Op.lt]: new Date(moment(_start).startOf('day'))
          },
          end_date: {
            [Op.gt]: new Date(moment(_end).startOf('day'))
          }
        }
      ]
    },
    raw: true
  });

  return items;
}

/* eslint-disable camelcase */
exports.fetchWithCount = function* (offset = 0, limit = 20, start, end, status = 0) {
  let _start = start;
  let _end = end;

  if (!_start) {
    _start = moment().startOf('day').valueOf();
  } else {
    _start = +_start;
  }

  if (!_end) {
    _end = moment(_start).endOf('day').valueOf();
  } else {
    _end = +_end;
  }

  if (!isFinite(_start)) return {};
  if (!isFinite(_end)) return {};
  if (!isFinite(+status)) return {};

  const items = yield Post.findAndCountAll({
    offset,
    limit,
    order: [['created_at', 'DESC'], ['id', 'DESC']],
    where: {
      status: +status,
      [Op.or]: [
        {
          start_date: {
            [Op.between]: [
              new Date(moment(_start).startOf('day')),
              new Date(moment(_start).endOf('day'))
            ]
          }
        },
        {
          end_date: {
            [Op.between]: [
              new Date(moment(_end).startOf('day')),
              new Date(moment(_end).endOf('day'))
            ]
          }
        },
        {
          start_date: {
            [Op.lt]: new Date(moment(_start).startOf('day'))
          },
          end_date: {
            [Op.gt]: new Date(moment(_end).startOf('day'))
          }
        }
      ]
    },
    raw: true
  });

  return items;
}

/* eslint-disable camelcase */
exports.fetchWithUser = function* (offset = 0, limit = 20, start, end, uid) {
  if (!uid) return [];
  if (!isFinite(+uid)) return [];

  let _start = start;
  let _end = end;

  if (!_start) {
    _start = moment().startOf('day').valueOf();
  } else {
    _start = +_start;
  }

  if (!_end) {
    _end = moment(_start).endOf('day').valueOf();
  } else {
    _end = +_end;
  }

  if (!isFinite(_start)) return [];
  if (!isFinite(_end)) return [];

  return yield Post.findAll({
    offset,
    limit,
    order: [['id', 'DESC']],
    where: {
      uid: +uid,
      status: 0,
      end_date: {
        [Op.gte]: new Date(_start)
      }
    },
    raw: true
  });
};

/* eslint-disable camelcase */
// 月曆一律用台北日期算，不看伺服器時區（伺服器設成 UTC 時，台北 0 點的活動才不會算到前一天）
function tpe (v) {
  const isParts = v && typeof v === 'object' && !(v instanceof Date)
  return isParts ? moment.utc(v).utcOffset(480, true) : moment(v).utcOffset(480)
}

exports.countPerDayInMonth = function *(year, month) {
  const out = []
  const startDateOut = []
  let _year = year
  let _month = month
  let totalDays

  if (!_year) {
    totalDays = tpe().endOf('month').date()
    _year = tpe().year()
    _month = tpe().month() + 1
  } else {
    totalDays = tpe({
      year: _year,
      month: _month - 1,
      day: 1
    }).endOf('month').date()
  }

  const startItems = yield Post.findAll({
    attributes: ['startDate', 'endDate'],
    order: [['start_date', 'ASC']],
    where: {
      status: 0,
      start_date: {
        [Op.between]: [
          new Date(tpe({
            year: _year,
            month: _month - 1,
            day: 1
          }).startOf('day')),
          new Date(tpe({
            year: _year,
            month: _month - 1,
            day: totalDays
          }).endOf('day'))
        ]
      }
    },
    raw: true
  })

  const endItems = yield Post.findAll({
    attributes: ['startDate', 'endDate'],
    order: [['start_date', 'ASC']],
    where: {
      status: 0,
      start_date: {
        [Op.notBetween]: [
          new Date(tpe({
            year: _year,
            month: _month - 1,
            day: 1
          }).startOf('day')),
          new Date(tpe({
            year: _year,
            month: _month - 1,
            day: totalDays
          }).endOf('day'))
        ]
      },
      end_date: {
        [Op.between]: [
          new Date(tpe({
            year: _year,
            month: _month - 1,
            day: 1
          }).startOf('day')),
          new Date(tpe({
            year: _year,
            month: _month - 1,
            day: totalDays
          }).endOf('day'))
        ]
      }
    },
    raw: true
  })

  const duringItems = yield Post.findAll({
    attributes: ['startDate', 'endDate'],
    order: [['start_date', 'ASC']],
    where: {
      status: 0,
      start_date: {
        [Op.lt]: new Date(tpe({
          year: _year,
          month: _month - 1,
          day: 1
        }).startOf('day'))
      },
      end_date: {
        [Op.gt]: new Date(tpe({
          year: _year,
          month: _month - 1,
          day: totalDays
        }).endOf('day'))
      }
    },
    raw: true
  })

  startItems.forEach(item => {
    const start = tpe(new Date(item.startDate)).date()
    const _diff = tpe(new Date(item.endDate))
      .diff(new Date(item.startDate), 'days')

    if (_diff >= 0) {
      for (const i of range(start, start + _diff + 1)) {
        if (typeof out[i] === 'undefined') {
          out[i] = 1
        } else {
          out[i] = out[i] + 1
        }
      }
    } else {
      if (typeof out[start] === 'undefined') {
        out[start] = 1
      } else {
        out[start] = out[start] + 1
      }
    }

    // 當天開始的活動數（原本只記 1，月曆要顯示數字）
    startDateOut[start] = (startDateOut[start] || 0) + 1
  })

  endItems.forEach(item => {
    const start = 1
    const _diff = tpe(new Date(item.endDate))
      .diff(tpe(new Date(item.endDate)).startOf('month'), 'days')

    if (_diff >= 0) {
      for (const i of range(start, start + _diff + 1)) {
        if (typeof out[i] === 'undefined') {
          out[i] = 1
        } else {
          out[i] = out[i] + 1
        }
      }
    }
  })

  duringItems.forEach(item => {
    const start = 1
    const _diff = tpe({
      year: _year,
      month: _month - 1,
      day: totalDays
    })
    .diff(tpe({
      year: _year,
      month: _month - 1,
      day: 1
    })
    , 'days')

    if (_diff >= 0) {
      for (const i of range(start, start + _diff + 1)) {
        if (typeof out[i] === 'undefined') {
          out[i] = 1
        } else {
          out[i] = out[i] + 1
        }
      }
    }
  })

  // Total in this month
  out[0] = reduce(compact(out), (sum, n) => sum + n )

  return { count: out, countStart: startDateOut }
}

function date_format (date, fm) {
  return moment(date).format(fm)
}

exports.update = function *(hid, post) {
  const fillable = [
    'type',
    'prop',
    'startDate',
    'endDate',
    'openDate',
    'closeDate',
    'dateType',
    'title',
    'content',
    'file',
    'lat',
    'lng',
    'place',
    'url',
    'status',
    'ocname',
    'cid',
    'country',
    'city',
    'zipcode',
    'address'
  ]
  const id = +hashids.decode(hid)
  if (!isFinite(id)) return false

  const p = yield Post.findOne({
    where: { id: id }
  })
  return yield p.update(post, { fields: fillable })
}

exports.destroy = function *(hid) {
  const id = +hashids.decode(hid)
  if (!isFinite(id)) return false
  const post = yield Post.findOne({ where: { id: id } })
  return yield post.destroy()
}

exports.updateGeo = function *(hid, geo) {
  const fillable = [
    'lat',
    'lng',
    'country',
    'city',
    'place',
    'zipcode',
    'address'
  ]
  const id = +hashids.decode(hid)
  if (!isFinite(id)) return false
  const p = yield Post.findOne({
    where: { id: id }
  })
  return yield p.update(geo, { fields: fillable })
}

/* eslint-disable camelcase */
// 公開搜尋（/api/v1/searches?scope=post、/search?q=）：標題、內文、地點、主辦教會名稱 LIKE 比對（2026-12-25）
// - 關鍵字先 normalizeQuery（去頭尾空白、非字串當空、最長 100 字）；空字串直接回 []，不再用 %% 列出全部
// - 使用者輸入的 % _ ! 先跳脫，再用 ESCAPE '!'，當一般字元比對
// - 值用 sequelize.escape 跳脫成字串常值再放進 literal（不是參數綁定），原字串不直接拼進 SQL
exports.search = function* (pattern, status, offset = 0, limit = 20) {
  const q = normalizeQuery(pattern)
  if (!q) return []
  const sequelize = models.sequelize
  const like = literal(
    sequelize.escape('%' + escapeLike(q) + '%') + " ESCAPE '" + LIKE_ESCAPE_CHAR + "'")
  const match = (field) => where(col('posts.' + field), Op.like, like)
  return yield Post.findAll({
    offset,
    limit,
    order: [['start_date', 'DESC']],
    attributes: [
      'id',
      'title',
      'created_at',
      'startDate',
      'endDate',
      'status',
      'prop',
      'type',
      'ocname',
      'cid',
      'place',
      'lat',
      'lng'
    ],
    // 公開搜尋（不用登入）：users 只拿來 inner join 篩掉沒有會員的文章，不帶任何會員欄位（email 不外露，2026-12-24）
    include: [{
      model: User,
      attributes: [],
      required: true
    }],
    where: {
      status,
      [Op.or]: [
        match('title'),
        match('content'),
        match('place'),
        match('ocname')
      ]
    },
    raw: true
  });
}

/* eslint-disable camelcase */
exports.searchWithCount = function* (pattern, status, offset = 0, limit = 20) {
  return yield Post.findAndCountAll({
    offset,
    limit,
    order: [['start_date', 'DESC']],
    attributes: ['id', 'title', 'created_at', 'status', 'prop', 'type'],
    include: [{
      model: User,
      attributes: ['email'],
      required: true
    }],
    where: {
      status,
      [Op.or]: [
        {
          title: {
            [Op.like]: `%${pattern}%`
          }
        },
        {
          content: {
            [Op.like]: `%${pattern}%`
          }
        },
        where(col('user.email'), {
          [Op.like]: `%${pattern}%`
        })
      ]
    },
    raw: true
  });
}

/* eslint-disable camelcase */
exports.loadAllPostId = function *() {
  return yield Post.findAll({
    attributes: ['id'],
    order: [[ 'created_at', 'DESC' ]],
    where: {
      status: 0
    },
    raw: true
  })
}

// sitemap 用：公開活動的 id 與最後修改時間，照 id 由小到大（分檔穩定：舊活動不會因為別則更新而換檔）
// B2（小薇 12/23 工單 R-vera-1223-01）：只收還沒結束＋一年內結束的活動（結束日 >= 台北今天 0 點往前 365 天）；
// 更舊的活動頁照常 200、只是不列進 sitemap。12/23 正式庫副本：公開 74,732 則 → 約 6,263 則
exports.SITEMAP_KEEP_DAYS = 365
exports.sitemapCutoff = function (now) {
  return new Date(taipeiMidnight(now || new Date()).getTime() - exports.SITEMAP_KEEP_DAYS * 24 * 3600 * 1000)
}
exports.loadPublicForSitemap = function *(now) {
  return yield Post.findAll({
    attributes: ['id', 'updated_at'],
    order: [[ 'id', 'ASC' ]],
    where: {
      status: 0,
      endDate: { [Op.gte]: exports.sitemapCutoff(now) }
    },
    raw: true
  })
}

// /llms.txt 的近期活動：公開、還沒結束（結束日 >= 台北今天 0 點）、30 天內才開始的（排除 2017～2037 這種長期刊登），開始日近的在前
exports.loadUpcomingForLlms = function *(limit) {
  const midnight = taipeiMidnight(new Date())
  return yield Post.findAll({
    attributes: ['id', 'title', 'startDate', 'endDate', 'place', 'city', 'prop'],
    order: [[ 'startDate', 'ASC' ], [ 'id', 'ASC' ]],
    where: {
      status: 0,
      endDate: { [Op.gte]: midnight },
      startDate: { [Op.gte]: new Date(midnight.getTime() - 30 * 24 * 3600 * 1000) }
    },
    limit: limit || 100,
    raw: true
  })
}

/* eslint-disable camelcase */
exports.loadAllCid = function* () {
  return yield Post.aggregate('cid', 'DISTINCT', {
    plain: false,
    where: {
      status: 0,
      cid: {
        [Op.ne]: null,
        [Op.gt]: 0
      }
    }
  });
}

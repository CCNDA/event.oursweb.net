// locations 同步與補資料 SQL：對真的 PostGIS 跑（Asana 1221800654139652，小鹿 2027-01-02 審查）
// 跑法：EVENT_PG_TEST=<資料庫名> make test-spec。🔴 會把那個庫的 posts、locations 砍掉重建，只能給專用的空測試庫；
// 名字不是 _test 結尾就不跑。沒有設就整段跳過（CI、沒有 PostGIS 的機器）。
import { expect } from 'chai'
import co from 'co'
import path from 'path'
import { spawn, spawnSync } from 'child_process'
import models from 'src/server/db/models'
import db from 'src/server/db'

const DB = process.env.EVENT_PG_TEST || ''
const on = /^[a-z0-9_]+_test$/.test(DB)
const SQL = path.join(process.cwd(), 'deploy/sql')
const APPLY = '2027-01-02_locations_sync.sql'
const UNDO = '2027-01-02_locations_sync_undo.sql'
const Loc = db.locations

function psql (args) {
  const r = spawnSync('psql', ['-X', '-q', '-A', '-t', '-w', '-d', DB].concat(args), { encoding: 'utf8', env: Object.assign({}, process.env, { PGOPTIONS: '-c lock_timeout=8s' }) }) // 前一項失敗留下鎖時不要卡死
  return { code: r.status, out: r.stdout + r.stderr }
}
const q = (sql) => { const r = psql(['-v', 'ON_ERROR_STOP=1', '-c', sql]); if (r.code) throw new Error(r.out); return r.out.trim() }
const file = (f, apply) => psql((apply ? ['-v', 'apply=1'] : []).concat(['-f', path.join(SQL, f)]))
// 整張表（含時間）做成一行，用來比「一模一樣」
const snap = () => q("SELECT coalesce(string_agg(concat_ws(',', id, post_id, encode(ST_AsEWKB(geometry), 'hex'), created_at, updated_at, deleted_at), ';' ORDER BY id), '') FROM locations")
const rows = () => q("SELECT coalesce(string_agg(concat_ws(',', post_id, ST_X(geometry), ST_Y(geometry), ST_SRID(geometry)), ';' ORDER BY post_id, id), '') FROM locations WHERE deleted_at IS NULL")
const check = () => psql(['-f', path.join(SQL, 'check_locations.sql')]).out.trim()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const step = (out, name) => (out.split('\n').filter((l) => l.indexOf(name + '|') === 0)[0] || '').split('|').slice(1).map(Number)

function schema () {
  q(`DROP TABLE IF EXISTS locations_sync_bak_20270102; DROP TABLE IF EXISTS locations; DROP TABLE IF EXISTS posts;
     CREATE TABLE posts (id bigserial PRIMARY KEY, title text, lat float8, lng float8, status int DEFAULT 0,
       start_date timestamptz DEFAULT now(), end_date timestamptz DEFAULT now() + interval '30 days', open_date timestamptz, close_date timestamptz, updated_at timestamptz DEFAULT '2024-01-02', deleted_at timestamptz);
     CREATE TABLE locations (id bigserial PRIMARY KEY, post_id bigint NOT NULL REFERENCES posts(id) ON UPDATE CASCADE ON DELETE CASCADE,
       geometry geometry(Point), created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, deleted_at timestamptz);`)
}
// 1 已經對（4326）、2 對但 SRID 0、3 位置舊了、4 座標是空的、5 漏掉、6 軟刪的列、7 活動刪了、8 活動清掉地點、9 沒有地點、10 (0,0)、11 超出範圍、12 只有緯度
function seed () {
  schema()
  q(`INSERT INTO posts (id, lat, lng, deleted_at) VALUES (1,25.1,121.1,null),(2,25.2,121.2,null),(3,25.3,121.3,null),(4,25.4,121.4,null),(5,25.5,121.5,null),(6,25.6,121.6,null),
       (7,25.7,121.7,now()),(8,null,null,null),(9,null,null,null),(10,0,0,null),(11,95,121,null),(12,25,null,null);
     SELECT setval('posts_id_seq', 100);
     INSERT INTO locations (post_id, geometry, created_at, updated_at, deleted_at) VALUES
       (1, ST_SetSRID(ST_MakePoint(121.1,25.1),4326), '2024-01-01', '2024-01-02', null),
       (2, ST_MakePoint(121.2,25.2), '2024-01-01', '2024-01-02', null),
       (3, ST_MakePoint(120,24), '2024-01-01', '2024-01-02', null),
       (4, null, '2024-01-01', '2024-01-02', null),
       (6, ST_MakePoint(121.6,25.6), '2024-01-01', '2024-01-02', '2024-02-01'),
       (7, ST_MakePoint(121.7,25.7), '2024-01-01', '2024-01-02', null),
       (8, ST_MakePoint(121.8,25.8), '2024-01-01', '2024-01-02', null);`)
}
const GOOD = '1,121.1,25.1,4326;2,121.2,25.2,4326;3,121.3,25.3,4326;4,121.4,25.4,4326;5,121.5,25.5,4326;6,121.6,25.6,4326'

;(on ? describe : describe.skip)('locations（真的 PostGIS）', function () {
  this.timeout(60000)
  const original = models.sequelize
  let pg

  before(function () {
    const Sequelize = original.constructor
    pg = new Sequelize(DB, process.env.USER, '', { dialect: 'postgres', host: '/var/run/postgresql', logging: false, pool: { max: 30 } })
    models.sequelize = pg
  })
  after(function *() {
    models.sequelize = original
    yield pg.close()
  })

  describe('補資料 SQL', function () {
    beforeEach(seed)

    it('試跑：數字對，資料、索引、備份表都沒改（流水號會往前，說明裡有寫）', function () {
      const a = snap()
      const seq = () => +q('SELECT last_value FROM locations_id_seq')
      const s = seq()
      const r = file(APPLY, false)
      expect(r.code, r.out).to.equal(0)
      expect(step(r.out, 'before')).to.deep.equal([1, 6, 6])
      expect(step(r.out, 'after')).to.deep.equal([6, 2, 1, 2, 2]) // 刪 7、8；只改 SRID 2；改位置 3、4；補 5、6
      expect(snap()).to.equal(a)
      expect(q("SELECT to_regclass('locations_sync_bak_20270102') IS NULL AND to_regclass('locations_post_id_key') IS NULL")).to.equal('t')
      expect(seq() - s).to.equal(2) // 補 5、6 用掉兩號；回滾收不回來
      expect(r.out).to.contain('流水號可能往前')
    })
    it('套用：空座標、舊位置、漏掉、軟刪、活動刪了、活動清掉地點，全部對齊；核對全 0', function () {
      expect(check()).to.equal('2|0|1|2|1|4|1')
      const r = file(APPLY, true)
      expect(r.code, r.out).to.equal(0)
      expect(rows()).to.equal(GOOD)
      expect(check()).to.equal('0|0|0|0|0|0|0')
      expect(q("SELECT count(*) FROM locations WHERE id <= 4 AND created_at = '2024-01-01' AND updated_at = '2024-01-02'")).to.equal('4')
      expect(q('SELECT count(*) FROM locations WHERE deleted_at IS NOT NULL')).to.equal('1')
    })
    it('再跑一次：0 筆；中間新增、改位置的活動，第二次會補到', function () {
      file(APPLY, true)
      const a = snap()
      let r = file(APPLY, true)
      expect(r.code, r.out).to.equal(0)
      expect(step(r.out, 'after')).to.deep.equal([6, 0, 0, 0, 0])
      expect(snap()).to.equal(a)
      q('INSERT INTO posts (id, lat, lng) VALUES (50, 24, 120.5); UPDATE posts SET lat = 26 WHERE id = 1')
      r = file(APPLY, true)
      expect(step(r.out, 'after')).to.deep.equal([7, 0, 0, 1, 1])
      expect(check()).to.equal('0|0|0|0|0|0|0')
    })
    it('還原：中間沒有人動活動，跑三次以後還原，每一列（含編號、時間、SRID）都跟一開始一樣', function () {
      const a = snap()
      for (let i = 0; i < 3; i++) expect(file(APPLY, true).code).to.equal(0)
      const mid = snap()
      expect(file(UNDO, false).code).to.equal(0)
      expect(snap()).to.equal(mid)
      const r = file(UNDO, true)
      expect(r.code, r.out).to.equal(0)
      expect(snap()).to.equal(a)
      expect(q("SELECT to_regclass('locations_sync_bak_20270102') IS NULL AND to_regclass('locations_post_id_key') IS NULL")).to.equal('t') // 索引、備份表都收掉
      expect(file(UNDO, true).code).to.not.equal(0) // 還原過了，再跑要停
    })
    it('還原：三次中間會員動過的活動維持現在的樣子，沒動過的退回一開始', function () {
      const a = snap()
      file(APPLY, true)
      q('UPDATE posts SET lat = 26 WHERE id IN (1, 3); INSERT INTO posts (id, lat, lng) VALUES (50, 24, 120.5)')
      file(APPLY, true)
      q('UPDATE posts SET deleted_at = now() WHERE id = 5')
      file(APPLY, true)
      const of = (x, ids) => x.split(';').filter((l) => ids.indexOf(+l.split(',')[1]) > -1).join(';')
      const mid = snap()
      const r = file(UNDO, true)
      expect(r.code, r.out).to.equal(0)
      expect(of(snap(), [1, 3, 5, 50])).to.equal(of(mid, [1, 3, 5, 50])) // 動過的、後來新增的：跟還原前一樣；5 已刪、不會回來
      expect(of(snap(), [2, 4, 6, 7, 8])).to.equal(of(a, [2, 4, 6, 7, 8]))
    })
    // 3 是改位置（U）、5 是補上去的（I）。位置一樣，但會員後來存過，不可以退
    ;[['改標題', ["title = 'x', updated_at = now()"], true],
      ['改走又改回', ['lat = lat + 1, updated_at = now()', 'lat = lat - 1, updated_at = now()'], true],
      ['改標題，但那時還是舊版程式、不會同步地點', ["title = 'x', updated_at = now()"], false],
      ['改標題以後又補過一次資料', ["title = 'x', updated_at = now()"], true, true],
      ['存檔在補資料之前、同步排在之後', [''], true]
    ].forEach(([name, sets, sync, again]) => it('還原：會員' + name + ' → 地點留著、一個字都沒變', function *() {
      file(APPLY, true)
      for (const set of sets) {
        if (set) q('UPDATE posts SET ' + set + ' WHERE id IN (3, 5)')
        if (sync) for (const id of [3, 5]) expect(yield Loc.syncPost(id)).to.equal('saved')
      }
      if (again) file(APPLY, true)
      const keep = () => q("SELECT string_agg(l::text, ';' ORDER BY id) FROM locations l WHERE post_id IN (3, 5)")
      const a = keep()
      const r = file(UNDO, true)
      expect(r.code, r.out).to.equal(0)
      expect(keep()).to.equal(a)
      expect(rows()).to.contain('3,121.3,25.3,4326').and.to.contain('5,121.5,25.5,4326')
      expect(rows()).to.not.contain('6,121.6') // 沒人動過的照樣收掉
    }))
    it('還原：補資料跑到一半，會員刪掉活動 → 不放回去', function *() {
      file(APPLY, true)
      q('TRUNCATE locations_sync_bak_20270102') // 備份表要先在，才停得住；清空就還是「第一次」
      q("INSERT INTO locations (post_id, geometry, created_at, updated_at) VALUES (9, ST_MakePoint(121.9,25.9), '2024-01-01', '2024-01-02')") // 9 沒有地點，這一列是多的
      const t = yield pg.transaction()
      yield pg.query('LOCK TABLE locations_sync_bak_20270102 IN SHARE MODE', { transaction: t }) // 讀完活動、要寫備份時停住
      const child = spawn('psql', ['-X', '-q', '-w', '-v', 'apply=1', '-d', DB, '-f', path.join(SQL, APPLY)])
      const ended = new Promise((resolve) => child.on('close', resolve))
      yield sleep(1000)
      expect(q("SELECT count(*) FROM pg_locks WHERE NOT granted AND relation = 'locations_sync_bak_20270102'::regclass")).to.equal('1') // 真的停在那裡
      q('UPDATE posts SET deleted_at = now(), updated_at = now() WHERE id = 9')
      const p = co(Loc.syncPost(9))
      yield sleep(300)
      yield t.commit()
      expect(yield ended).to.equal(0)
      expect(yield p).to.equal('removed')
      const r = file(UNDO, true)
      expect(r.code, r.out).to.equal(0)
      expect(q('SELECT count(*) FROM locations WHERE post_id = 9')).to.equal('0')
    })
    it('還原跑的時候，會員存活動要等它做完（不會判斷完才被刪）', function *() {
      file(APPLY, true)
      const t = yield pg.transaction()
      yield pg.query('LOCK TABLE locations IN ROW EXCLUSIVE MODE', { transaction: t }) // 讓還原停在等 locations
      const child = spawn('psql', ['-X', '-q', '-w', '-v', 'apply=1', '-d', DB, '-f', path.join(SQL, UNDO)])
      const ended = new Promise((resolve) => child.on('close', resolve))
      yield sleep(1000)
      const w = psql(['-v', 'ON_ERROR_STOP=1', '-c', 'BEGIN; LOCK TABLE posts IN ROW EXCLUSIVE MODE NOWAIT; ROLLBACK'])
      const rd = psql(['-c', 'SELECT count(*) FROM posts'])
      yield t.rollback()
      expect(yield ended).to.equal(0)
      expect(w.out).to.contain('could not obtain lock')
      expect(rd.out.trim()).to.equal('12')
    })
    it('還原：套用以後會員自己改過的位置留著，不退回舊的', function *() {
      file(APPLY, true)
      q('UPDATE posts SET lat = 22.6, lng = 120.3 WHERE id IN (3, 5)')
      yield Loc.syncPost(3)
      yield Loc.syncPost(5)
      const r = file(UNDO, true)
      expect(r.code, r.out).to.equal(0)
      expect(rows()).to.contain('3,120.3,22.6,4326').and.to.contain('5,120.3,22.6,4326')
      expect(step(r.out, 'after')[2]).to.equal(2)
    })
    // 7 活動早就刪了、8 沒有地點，套用時都拿掉舊的那一列。之後會員又動了 8
    ;[['會員刪掉活動', 'UPDATE posts SET deleted_at = now(), updated_at = now() WHERE id = 8'],
      ['會員設了地點又清掉', "UPDATE posts SET updated_at = '2026-01-01' WHERE id = 8"],
      ['活動刪除時間變了（刪掉、恢復、又刪掉）', "UPDATE posts SET deleted_at = '2026-01-01' WHERE id = 8"],
      ['座標從空的變成 (0,0)', 'UPDATE posts SET lat = 0, lng = 0 WHERE id = 8']
    ].forEach(([name, sql]) => it('還原：套用時拿掉的舊列，' + name + ' → 不放回去', function *() {
      const a = snap()
      file(APPLY, true)
      q(sql)
      yield Loc.syncPost(8)
      const r = file(UNDO, true)
      expect(r.code, r.out).to.equal(0)
      expect(q('SELECT count(*) FROM locations WHERE post_id = 8')).to.equal('0')
      expect(q('SELECT count(*) FROM locations WHERE post_id = 7')).to.equal('1') // 沒有人動過的照樣放回
      expect(step(r.out, 'after')[2]).to.equal(1)
      expect(snap()).to.equal(a.split(';').filter((x) => x.split(',')[1] !== '8').join(';'))
    }))
    ;[['同一個活動有兩列', "INSERT INTO locations (post_id, geometry, created_at, updated_at) VALUES (1, ST_MakePoint(121.1,25.1), now(), now())"],
      ['有別的 SRID', 'UPDATE locations SET geometry = ST_SetSRID(ST_MakePoint(1,1), 3857) WHERE post_id = 1'],
      ['同名的索引不是唯一索引', 'CREATE INDEX locations_post_id_key ON locations (post_id) WHERE deleted_at IS NULL'],
      ['同名的唯一索引條件不一樣', 'CREATE UNIQUE INDEX locations_post_id_key ON locations (post_id)'],
      ['表上有 trigger', "CREATE OR REPLACE FUNCTION _noop() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER t BEFORE UPDATE ON locations FOR EACH ROW EXECUTE FUNCTION _noop()"]
    ].forEach(([name, sql]) => it('先停下來、什麼都不改：' + name, function () {
      q(sql)
      const a = snap()
      const r = file(APPLY, true)
      expect(r.code).to.not.equal(0)
      expect(r.out).to.contain('guard1')
      expect(snap()).to.equal(a)
    }))
    it('一開始讀活動以前就擋住別人寫 locations（讀還是可以）', function *() {
      const t = yield pg.transaction()
      yield pg.query('LOCK TABLE posts IN ACCESS EXCLUSIVE MODE', { transaction: t }) // 讓它停在讀活動那一步
      const child = spawn('psql', ['-X', '-q', '-w', '-d', DB, '-f', path.join(SQL, APPLY)])
      const ended = new Promise((resolve) => child.on('close', resolve))
      yield sleep(1200)
      const w = psql(['-v', 'ON_ERROR_STOP=1', '-c', 'BEGIN; LOCK TABLE locations IN ROW EXCLUSIVE MODE NOWAIT; ROLLBACK'])
      const r = psql(['-c', 'SELECT count(*) FROM locations'])
      yield t.rollback()
      expect(yield ended).to.equal(0)
      expect(w.out).to.contain('could not obtain lock')
      expect(r.out.trim()).to.equal('7')
    })
    it('別人鎖著 locations 超過 5 秒：停下來、什麼都不改', function *() {
      const a = snap()
      const t = yield pg.transaction()
      yield pg.query('LOCK TABLE locations IN ROW EXCLUSIVE MODE', { transaction: t })
      const r = file(APPLY, true)
      yield t.rollback()
      expect(r.code).to.not.equal(0)
      expect(r.out).to.contain('lock timeout')
      expect(snap()).to.equal(a)
    })
  })

  describe('syncPost', function () {
    beforeEach(function () { seed(); file(APPLY, true) })

    it('新活動 → 一列、4326；改位置 → 更新同一列；小數一位不差，核對全 0', function *() {
      q('INSERT INTO posts (id, lat, lng) VALUES (60, 25.047823456789012, 121.51700000000001)')
      expect(yield Loc.syncPost(60)).to.equal('saved')
      const id = q('SELECT id FROM locations WHERE post_id = 60')
      expect(check()).to.equal('0|0|0|0|0|0|0')
      q('UPDATE posts SET lat = 24.1 WHERE id = 60')
      expect(yield Loc.syncPost(60)).to.equal('saved')
      expect(q('SELECT id FROM locations WHERE post_id = 60')).to.equal(id)
      expect(check()).to.equal('0|0|0|0|0|0|0')
    })
    it('清掉地點、(0,0)、超出範圍、活動刪了、活動不存在 → 拿掉', function *() {
      q('UPDATE posts SET lat = null, lng = null WHERE id = 1; UPDATE posts SET lat = 0, lng = 0 WHERE id = 2; UPDATE posts SET lat = 95 WHERE id = 3; UPDATE posts SET deleted_at = now() WHERE id = 4')
      for (const id of [1, 2, 3, 4, 99999]) expect(yield Loc.syncPost(id)).to.equal('removed')
      expect(rows()).to.equal(GOOD.split(';').slice(4).join(';'))
      expect(check()).to.equal('0|0|0|0|0|0|0')
    })
    it('清掉地點、刪掉活動：只拿掉有效的列，以前軟刪的歷史留著；退版還原以後也還在', function *() {
      const old = () => q('SELECT id, post_id, deleted_at FROM locations WHERE deleted_at IS NOT NULL')
      const a = old()
      expect(a).to.contain('|6|')
      q('UPDATE posts SET lat = null, lng = null, updated_at = now() WHERE id = 6')
      expect(yield Loc.syncPost(6)).to.equal('removed')
      expect(old()).to.equal(a)
      expect(q('SELECT count(*) FROM locations WHERE post_id = 6 AND deleted_at IS NULL')).to.equal('0')
      q('UPDATE posts SET deleted_at = now(), updated_at = now() WHERE id = 6')
      expect(yield Loc.syncPost(6)).to.equal('removed')
      expect(old()).to.equal(a)
      expect(file(UNDO, true).code).to.equal(0)
      expect(old()).to.equal(a)
      expect(q('SELECT count(*) FROM locations WHERE post_id = 6')).to.equal('1')
    })
    it('編號不對 → skip，不動資料', function *() {
      const a = snap()
      for (const id of [null, undefined, '', 'abc', '1;drop', -1, 0, 1.5, NaN]) expect(yield Loc.syncPost(id)).to.equal('skip')
      expect(snap()).to.equal(a)
    })
    it('同一個新活動同時同步 20 次 → 只有一列，沒有一次出錯', function *() {
      q('INSERT INTO posts (id, lat, lng) VALUES (61, 24, 121)')
      const r = yield Array.from({ length: 20 }, () => Loc.syncPost(61))
      expect(r.every((x) => x === 'saved')).to.equal(true)
      expect(q('SELECT count(*) FROM locations WHERE post_id = 61')).to.equal('1')
    })
    it('補資料跑到一半，會員存了新位置 → 等它做完再寫，最後一列、是會員存的位置', function *() {
      q('INSERT INTO posts (id, lat, lng) VALUES (62, 24, 121)')
      const t = yield pg.transaction()
      yield pg.query('LOCK TABLE locations IN SHARE ROW EXCLUSIVE MODE', { transaction: t })
      let done = false
      q('UPDATE posts SET lat = 23.5, lng = 120.9 WHERE id = 62')
      const p = co(Loc.syncPost(62)).then((x) => { done = true; return x })
      yield sleep(400)
      expect(done).to.equal(false) // 真的有在等
      // 外鍵檢查要鎖同一個活動：鎖的種類不對，這裡會兩邊互等
      yield pg.query('INSERT INTO locations (post_id, geometry, created_at, updated_at) VALUES (62, ST_SetSRID(ST_MakePoint(121, 24), 4326), now(), now())', { transaction: t })
      yield t.commit()
      expect(yield p).to.equal('saved')
      expect(q('SELECT count(*) FROM locations WHERE post_id = 62')).to.equal('1')
      expect(check()).to.equal('0|0|0|0|0|0|0')
    })
    it('兩個人先後改位置，先改的比較晚同步 → 還是最後存的位置', function *() {
      q('UPDATE posts SET lat = 23.1 WHERE id = 1')
      const t = yield pg.transaction()
      yield pg.query('UPDATE posts SET lat = 22.2 WHERE id = 1', { transaction: t }) // 第二個人正在存
      const p = co(Loc.syncPost(1)) // 第一個人的同步：排在後面
      yield sleep(300)
      yield t.commit()
      yield p
      expect(check()).to.equal('0|0|0|0|0|0|0')
      expect(rows()).to.contain('1,121.1,22.2,4326')
    })
    it('前一個人剛寫好地點、後一個人清掉地點 → 最後沒有地點', function *() {
      q('INSERT INTO posts (id, lat, lng) VALUES (63, 24, 121)')
      const t = yield pg.transaction()
      yield pg.query('SELECT 1 FROM posts WHERE id = 63 FOR NO KEY UPDATE', { transaction: t })
      const p = co(Loc.syncPost(63))
      yield sleep(300)
      yield pg.query('INSERT INTO locations (post_id, geometry, created_at, updated_at) VALUES (63, ST_SetSRID(ST_MakePoint(121, 24), 4326), now(), now())', { transaction: t })
      yield pg.query('UPDATE posts SET lat = null, lng = null WHERE id = 63', { transaction: t })
      yield t.commit()
      expect(yield p).to.equal('removed')
      expect(q('SELECT count(*) FROM locations WHERE post_id = 63')).to.equal('0')
    })
    it('唯一索引不見了 → 丟錯（呼叫端會記），核對抓得到', function *() {
      q('DROP INDEX locations_post_id_key')
      let err
      try { yield Loc.syncPost(1) } catch (e) { err = e }
      expect(err && err.message).to.contain('ON CONFLICT')
      expect(check()).to.equal('0|0|0|0|0|0|1')
    })
  })

  describe('每日核對的索引那一項', function () {
    beforeEach(function () { seed(); file(APPLY, true) })
    ;[['條件不一樣', 'CREATE UNIQUE INDEX locations_post_id_key ON locations (post_id) WHERE deleted_at IS NULL AND id > 0'],
      ['欄位不一樣', 'CREATE UNIQUE INDEX locations_post_id_key ON locations (id) WHERE deleted_at IS NULL'],
      ['在別張表上', 'CREATE UNIQUE INDEX locations_post_id_key ON posts (id) WHERE deleted_at IS NULL'],
      ['不是唯一', 'CREATE INDEX locations_post_id_key ON locations (post_id) WHERE deleted_at IS NULL']
    ].forEach(([name, sql]) => it('同名的索引，' + name + ' → 抓得到', function () {
      expect(check()).to.equal('0|0|0|0|0|0|0')
      q('DROP INDEX locations_post_id_key; ' + sql)
      expect(check()).to.equal('0|0|0|0|0|0|1')
    }))
  })

  describe('附近清單', function () {
    it('補之前漏掉四個；補完全部找得到；刪掉的活動、軟刪的列不出現', function *() {
      seed()
      const near = function* () { return (yield Loc.nearBy(50, { lat: 25.4, lng: 121.4, dist: 50000 })).map((x) => +x.id).sort() }
      expect(yield* near()).to.deep.equal([1, 2])
      file(APPLY, true)
      expect(yield* near()).to.deep.equal([1, 2, 3, 4, 5, 6])
    })
  })
})

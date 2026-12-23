#!/usr/bin/env bash
# deploy/deploy.sh 的離線測試：假 origin、假 pm2、假 make、本機假網站；不碰 vm08
# 用法：bash deploy/test_deploy.sh deploy/deploy.sh
set -uo pipefail
SCRIPT="$(readlink -f "$1")"
# 腳本用 node 解析 pm2 jlist；測試機 node 只在 nvm 裡（用真的 HOME 載入，之後 run() 才換假 HOME）
[ -s "$HOME/.nvm/nvm.sh" ] && { . "$HOME/.nvm/nvm.sh" >/dev/null; nvm use 22 >/dev/null 2>&1 || nvm use default >/dev/null 2>&1; }
command -v node >/dev/null || { echo "測試需要 node"; exit 2; }
W="$(mktemp -d)"; trap 'kill $SRV 2>/dev/null; rm -rf "$W"' EXIT
pass=0; failn=0
ok()  { echo "PASS $1"; pass=$((pass+1)); }
bad() { echo "FAIL $1"; failn=$((failn+1)); }

# 假網站：/ 與抽查頁 200，擋的路徑 404；/ 可由 $W/site_down 控制成 502
cat > "$W/srv.py" <<'PY'
import http.server, os, sys
W = sys.argv[2]
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        p = self.path.split("?")[0]
        ctype, body = "text/plain", b"x"
        if p in ("/", "/api/v1/posts", "/sitemap.xml", "/robots.txt"):
            code = 502 if os.path.exists(W + "/site_down") and p == "/" else 200
        elif os.path.exists(W + "/leak_env") and p == "/.env":
            code, body = 200, b"SECRET_KEY=x\n"                       # 真的把檔案內容送出去（text/plain）
        elif os.path.exists(W + "/leak_html") and p == "/.git/config":
            code, ctype, body = 200, "text/html", b"<html>[core]</html>"  # HTML 但不是本站樣板
        elif os.path.exists(W + "/spa_fallback"):
            # 正式站：找不到的網址回 SPA 首頁 HTML 200（12/23 1.4.0 誤報的情形）
            code, ctype = 200, "text/html; charset=utf-8"
            body = ('<!DOCTYPE html><html><head><title></title></head><body><div id="app"></div>'
                    '<div class="site-version">v1</div></body></html>').encode()
        else:
            code = 404
        self.send_response(code); self.send_header("Content-Type", ctype); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
PY
PORT=$((20000 + RANDOM % 20000))
python3 "$W/srv.py" "$PORT" "$W" & SRV=$!
sleep 1

# 假 pm2：狀態存在 $W/pm2.json；reload <id> 把那個程序的 restart+1、pid 換新；$W/pm2_fail_reload 存在時 reload 後變 errored
cat > "$W/pm2" <<'SH'
#!/usr/bin/env bash
W="$(dirname "$0")"; F="$W/pm2.json"
case "$1" in
  jlist) cat "$F" ;;
  reload) echo "$2" >> "$W/reload_calls"
          [ -e "$W/pm2_eat_stdin" ] && cat >/dev/null   # 模擬真的 pm2 讀走 stdin
          python3 - "$F" "$2" "$W" <<'PY'
import json, sys, os, random
f, i, w = sys.argv[1], int(sys.argv[2]), sys.argv[3]
d = json.load(open(f))
for p in d:
    if p["pm_id"] == i:
        p["pm2_env"]["restart_time"] += 1; p["pid"] = random.randint(10000, 99999)
        open(w + "/new_pids", "a").write("%d\n" % p["pid"])
        if os.path.exists(w + "/pm2_fail_reload"): p["pm2_env"]["status"] = "errored"
json.dump(d, open(f, "w"))
PY
  ;;
  logs) echo "" ;;
esac
SH
chmod +x "$W/pm2"
mkdir -p "$W/bin"
cat > "$W/bin/make" <<'SH'
#!/usr/bin/env bash
[ -e "$MAKE_FAIL" ] && { echo "boom"; exit 2; }
mkdir -p lib public/assets; echo built > lib/built.js; echo ok
SH
# 假 ss：deploy.sh 的 serving_pids 先用 ss 查「dport＝app port」找自己探測連線的本機埠（這裡直接交給真的 ss，
# 探測連線是真的連到假網站），再查「sport＝app port」看服務端那頭每條連線是哪個 pid（這裡用假的：
# 把真的探測連線輪流分給 pm2.json 裡 online 的 events 程序，跟 pm2 cluster 輪流分配一樣）。
#   $W/new_not_serving 存在：reload 出來的新 pid 不接連線（新程序 online 但還沒聽 port；大沈反例 2）
#   $W/drop_after 存在：第 3 次以後（＝換第二個之前）新 pid 不接連線（換好的那個後來掛了）
#   $W/stale_222 存在：pid 222 不接新連線，但還留著一條舊連線（對端埠 49000；大沈 12/22 反例）
#   $W/no_pid 存在：服務端那頭 ss 看不到 pid（權限不夠之類；大沈 12/22：看不到就不能算數）
#   $W/same_port_222 存在：pid 222 不接新連線，但有一條別的位址的舊連線剛好用了跟第一條探測一樣的埠號
#                          （10.0.0.2:<埠> → 10.0.0.1:app port；大沈 12/22 第三輪反例 1）
#   $W/v6mapped 存在：服務端那頭的位址印成 IPv4 映射（[::ffff:127.0.0.1]:埠），要照樣認得
command -v ss > "$W/real_ss" || { echo "測試需要 ss"; exit 2; }
# 退回故障注入（只有 do_restore 帶 INJECT=1 時才放進 PATH）：
#   FAIL_MV=<正規式>：來源路徑對到就讓 mv 失敗
#   FAKE_GIT_PARTIAL=<sha>：git reset --hard <sha> 照做，但回報失敗（HEAD 已經動了；大沈 12/22 第三輪反例 2 後半）
#   BREAK_GIT_ON_FAIL=1：注入的 mv 失敗之後，git 的 rev-parse／diff／status 一律回 128、不輸出（大沈 12/22 第四輪反例 2）；
#     這時有人呼叫 git reset 就記到 $W/git_reset_calls
mkdir -p "$W/fakebin"
command -v mv > "$W/real_mv"; command -v git > "$W/real_git"
cat > "$W/fakebin/mv" <<'SH'
#!/usr/bin/env bash
W="$(dirname "$(dirname "$0")")"
if [ -n "${FAIL_MV:-}" ] && [[ "$1" =~ $FAIL_MV ]]; then
  [ "${BREAK_GIT_ON_FAIL:-0}" = 1 ] && touch "$W/git_query_broken"
  echo "mv: 注入失敗 $1" >&2; exit 1
fi
exec "$(cat "$W/real_mv")" "$@"
SH
cat > "$W/fakebin/git" <<'SH'
#!/usr/bin/env bash
W="$(dirname "$(dirname "$0")")"
if [ -e "$W/git_query_broken" ]; then
  case " $* " in *" reset "*) echo "$*" >> "$W/git_reset_calls" ;; esac
  case " $* " in *" rev-parse "*|*" diff "*|*" status "*) exit 128 ;; esac
fi
if [ -n "${FAKE_GIT_PARTIAL:-}" ] && [[ "$*" == *"reset --hard $FAKE_GIT_PARTIAL"* ]]; then
  "$(cat "$W/real_git")" "$@"; echo "git: 注入失敗（reset 其實做了）" >&2; exit 1
fi
exec "$(cat "$W/real_git")" "$@"
SH
chmod +x "$W/fakebin/"*
cat > "$W/fake_ss.py" <<'PY'
import json, sys, os, subprocess
w, n, port, real = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
f = lambda x: os.path.exists(w + "/" + x)
new = set(open(w + "/new_pids").read().split()) if f("new_pids") else set()
hide = f("new_not_serving") or (f("drop_after") and n >= 3)
pids = [p["pid"] for p in json.load(open(w + "/pm2.json"))
        if p["name"] == "events" and p["pm2_env"]["status"] == "online"
        and not (hide and str(p["pid"]) in new) and not ((f("stale_222") or f("same_port_222")) and p["pid"] == 222)]
out = subprocess.run([real, "-Htn", "state", "established", "( dport = :%s )" % port],
                     capture_output=True, text=True).stdout
clients = sorted(l.split()[2].rsplit(":", 1)[1] for l in out.splitlines() if l.strip())
for i, c in enumerate(clients):
    if not pids: break
    users = "" if f("no_pid") else ' users:(("node",pid=%d,fd=20))' % pids[i % len(pids)]
    a = "[::ffff:127.0.0.1]" if f("v6mapped") else "127.0.0.1"
    print("0 0 %s:%s %s:%s%s" % (a, port, a, c, users))
if f("same_port_222") and clients:
    print('0 0 10.0.0.1:%s 10.0.0.2:%s users:(("node",pid=222,fd=21))' % (port, clients[0]))
if f("stale_222"):
    print('0 0 127.0.0.1:%s 127.0.0.1:49000 users:(("node",pid=222,fd=21))' % port)
PY
cat > "$W/bin/ss" <<'SH'
#!/usr/bin/env bash
W="$(dirname "$(dirname "$0")")"
case "$*" in *dport*) exec "$(cat "$W/real_ss")" "$@" ;; esac
echo x >> "$W/ss_calls"
port="$(grep -o 'sport = :[0-9]*' <<< "$*" | grep -o '[0-9]*$')"
python3 "$W/fake_ss.py" "$W" "$(wc -l < "$W/ss_calls")" "$port" "$(cat "$W/real_ss")"
SH
for t in babel webpack; do printf '#!/bin/sh\nexit 0\n' > "$W/bin/$t"; done
chmod +x "$W/bin/"*

reset_pm2() { # $1=第二個程序狀態 $2=有值時多一個 id 3 的 events（狀態用 $2）
  local extra=""
  [ -n "${2:-}" ] && extra=",{\"pm_id\":3,\"name\":\"events\",\"pid\":333,\"pm2_env\":{\"status\":\"$2\",\"restart_time\":0}}"
  cat > "$W/pm2.json" <<JS
[{"pm_id":0,"name":"pm2-logrotate","pid":1,"pm2_env":{"status":"online","restart_time":0}},
 {"pm_id":1,"name":"events","pid":111,"pm2_env":{"status":"online","restart_time":3}},
 {"pm_id":2,"name":"events","pid":222,"pm2_env":{"status":"${1:-online}","restart_time":5}}$extra]
JS
  rm -f "$W/reload_calls" "$W/pm2_fail_reload" "$W/site_down" "$W/pm2_eat_stdin" \
        "$W/ss_calls" "$W/new_pids" "$W/new_not_serving" "$W/drop_after" "$W/stale_222" "$W/no_pid" "$W/same_port_222" "$W/v6mapped" \
        "$W/spa_fallback" "$W/leak_env" "$W/leak_html"
}

setup_repo() {
  rm -rf "$W/origin.git" "$W/seed" "$W/live" "$W/backup"
  git init -q --bare -b master "$W/origin.git"
  git clone -q "$W/origin.git" "$W/seed" 2>/dev/null
  ( cd "$W/seed" && git checkout -q -b master
    printf '{\n  "name": "events",\n  "version": "1.3.4",\n  "dependencies": { "koa": "1.0.0" }\n}\n' > package.json
    echo "lock 1" > yarn.lock; echo 1.3.4 > VERSION; mkdir -p src; echo a > src/a.js
    printf 'lib/\npublic/assets\nnode_modules\nstorage/*\nconfig/production.json\n' > .gitignore
    git add -A && git -c user.name=t -c user.email=t@t commit -qm init && git push -q origin master )
  git clone -q "$W/origin.git" "$W/live"
  ( cd "$W/live" && mkdir -p config node_modules/x storage lib public/assets \
      && echo '{}' > config/production.json && echo db > storage/sessions.sqlite \
      && echo s > storage/webpack-stats.json && echo s > storage/webpack-admin-stats.json && echo old > lib/old.js )
}
push_change() { # $1=描述 $2=要跑的指令（在 seed 裡）
  ( cd "$W/seed" && eval "$2" && git add -A && git -c user.name=t -c user.email=t@t commit -qm "$1" && git push -q origin master )
}
run() {
  ( cd "$W/live" && HOME="$W/home" PATH="$W/bin:$PATH" EV_ROOT="$W/live" EV_BASE="http://127.0.0.1:$PORT" \
    EV_WAIT=0 EV_TRIES=2 EV_STEP=0 EV_APP_PORT="$PORT" SS_BIN="$W/bin/ss" EV_BACKUP_DIR="$W/backup" PM2_BIN="$W/pm2" EV_SKIP_NVM=1 MAKE_FAIL="$W/make_fail" \
    bash "$SCRIPT" ) > "$W/out.txt" 2>&1
  echo $?
}
mkdir -p "$W/home"
head_of() { git -C "$W/live" rev-parse --short HEAD; }
origin_head() { git -C "$W/seed" rev-parse --short HEAD; }

echo "== T1 沒有新 commit：只抽查、不 reload、exit 0"
setup_repo; reset_pm2
rc=$(run)
[ "$rc" = 0 ] && grep -q "沒有新 commit" "$W/out.txt" && [ ! -e "$W/reload_calls" ] && ok T1 || { bad T1; cat "$W/out.txt"; }

echo "== T2 一般更新：備份、ff、build、兩個程序各 reload 一次、exit 0"
setup_repo; reset_pm2; push_change "code" 'echo b > src/a.js; sed -i "s/1.3.4/1.3.5/" package.json VERSION'
rc=$(run)
calls="$(tr '\n' ' ' < "$W/reload_calls" 2>/dev/null)"
[ "$rc" = 0 ] && [ "$(head_of)" = "$(origin_head)" ] && [ "$calls" = "1 2 " ] && ls "$W/backup"/events-code-*.tgz >/dev/null 2>&1 \
  && tar tzf "$W"/backup/events-code-*.tgz | grep -q "storage/webpack-stats.json" && ! tar tzf "$W"/backup/events-code-*.tgz | grep -q sessions.sqlite \
  && ok "T2（reload 順序：$calls；版號那行改動不算相依）" || { bad T2; cat "$W/out.txt"; }

echo "== T3 yarn.lock 有變：停、正式目錄沒動、沒 reload、沒備份"
setup_repo; reset_pm2; before="$(head_of)"; push_change "lock" 'echo "lock 2" > yarn.lock'
rc=$(run)
[ "$rc" != 0 ] && [ "$(head_of)" = "$before" ] && [ ! -e "$W/reload_calls" ] && grep -q "相依套件有變" "$W/out.txt" && [ ! -d "$W/backup" ] && ok T3 || { bad T3; cat "$W/out.txt"; }

echo "== T4 package.json 相依那行有變：停"
setup_repo; reset_pm2; before="$(head_of)"; push_change "dep" 'sed -i "s/1.0.0/2.0.0/" package.json'
rc=$(run)
[ "$rc" != 0 ] && [ "$(head_of)" = "$before" ] && grep -q "package.json" "$W/out.txt" && ok T4 || { bad T4; cat "$W/out.txt"; }

# 照 deploy.sh 印出的那一行真的跑退回（不只看有沒有印字；大沈 12/21）
do_restore() {
  local line; line="$(grep -E '^   bash .*restore\.sh ' "$W/out.txt" | tail -1)"
  [ -n "$line" ] || { echo "(沒印退回指令)"; return 1; }
  ( cd / && if [ "${INJECT:-0}" = 1 ]; then export PATH="$W/fakebin:$PATH" FAIL_MV="${FAIL_MV:-}" FAKE_GIT_PARTIAL="${FAKE_GIT_PARTIAL:-}" BREAK_GIT_ON_FAIL="${BREAK_GIT_ON_FAIL:-0}"; fi
    eval "$line" ) > "$W/restore_out.txt" 2>&1 || { cat "$W/restore_out.txt"; return 1; }
}
# 退回後要跟部署前一樣：HEAD 是舊版、舊的 build 產出在、session 沒被動
restored_ok() { # $1=舊 HEAD
  [ "$(head_of)" = "$1" ] && [ -z "$(git -C "$W/live" status --porcelain --untracked-files=no)" ] \
    && [ "$(cat "$W/live/lib/old.js")" = old ] && [ "$(cat "$W/live/storage/sessions.sqlite")" = db ] \
    && [ -d "$W/live/node_modules/x" ] && [ -d "$W/live/public/assets" ] && [ "$(cat "$W/live/storage/webpack-stats.json")" = s ]
}

echo "== T5 build 失敗：exit 非 0、沒 reload、印出的退回指令真的跑得回去（新版新增的 git 檔也拿掉）"
setup_repo; reset_pm2; before="$(head_of)"; push_change "code" 'echo c > src/a.js; echo n > src/new.js'; touch "$W/make_fail"
rc=$(run); rm -f "$W/make_fail"
[ "$rc" != 0 ] && [ ! -e "$W/reload_calls" ] && do_restore && restored_ok "$before" && [ ! -e "$W/live/src/new.js" ] \
  && ok T5 || { bad T5; cat "$W/out.txt"; }

echo "== T6 只有一個程序 online：不動、停"
setup_repo; reset_pm2 stopped; before="$(head_of)"; push_change "code" 'echo d > src/a.js'
rc=$(run)
[ "$rc" != 0 ] && [ "$(head_of)" = "$before" ] && grep -q "少於 2 個" "$W/out.txt" && ok T6 || { bad T6; cat "$W/out.txt"; }

echo "== T7 第一個程序 reload 後壞掉：停在第一個、不換第二個；退回後 build 新增的 lib/built.js 不留（大沈反例 3）"
setup_repo; reset_pm2; before="$(head_of)"; push_change "code" 'echo e > src/a.js'; touch "$W/pm2_fail_reload"
rc=$(run)
calls="$(tr '\n' ' ' < "$W/reload_calls" 2>/dev/null)"
[ "$rc" != 0 ] && [ "$calls" = "1 " ] && grep -q "換版後不對" "$W/out.txt" && grep -q "已經換過的程序 id： 1" "$W/out.txt" \
  && [ -e "$W/live/lib/built.js" ] && do_restore && restored_ok "$before" && [ ! -e "$W/live/lib/built.js" ] \
  && ls "$W/live"/.replaced-*/lib/built.js >/dev/null 2>&1 && ok T7 || { bad T7; cat "$W/out.txt"; cat "$W/restore_out.txt" 2>/dev/null; }

echo "== T8 換完站回 502：停在第一個"
setup_repo; reset_pm2; push_change "code" 'echo f > src/a.js'; touch "$W/site_down"
rc=$(run)
calls="$(tr '\n' ' ' < "$W/reload_calls" 2>/dev/null)"
[ "$rc" != 0 ] && [ "$calls" = "1 " ] && ok T8 || { bad T8; cat "$W/out.txt"; }

echo "== T9 主機工作區有修改：停"
setup_repo; reset_pm2; echo x >> "$W/live/src/a.js"; push_change "code" 'echo g > src/a.js'
rc=$(run)
[ "$rc" != 0 ] && grep -q "未提交的修改" "$W/out.txt" && [ ! -e "$W/reload_calls" ] && ok T9 || { bad T9; cat "$W/out.txt"; }

echo "== T10 pm2 reload 會讀 stdin：兩個都還是要換到（小布 12/20 審）"
setup_repo; reset_pm2; push_change "code" 'echo h > src/a.js'; touch "$W/pm2_eat_stdin"
rc=$(run)
calls="$(tr '\n' ' ' < "$W/reload_calls" 2>/dev/null)"
[ "$rc" = 0 ] && [ "$calls" = "1 2 " ] && ok T10 || { bad T10; cat "$W/out.txt"; }

echo "== T11 3 個程序其中 1 個 stopped：只換 online 的 2 個、成功"
setup_repo; reset_pm2 online stopped; push_change "code" 'echo i > src/a.js'
rc=$(run)
calls="$(tr '\n' ' ' < "$W/reload_calls" 2>/dev/null)"
[ "$rc" = 0 ] && [ "$calls" = "1 2 " ] && ok T11 || { bad T11; cat "$W/out.txt"; }

echo "== T12 大沈反例 1：「\"version\": …, \"dependencies\": …」在同一行、兩個一起改：停"
setup_repo; reset_pm2; before="$(head_of)"
push_change "oneline" 'printf "{\n  \"name\": \"events\",\n  \"version\": \"1.3.4\", \"dependencies\": { \"koa\": \"1.0.0\" }\n}\n" > package.json'
git -C "$W/live" pull -q origin master; before="$(head_of)"
push_change "dep" 'printf "{\n  \"name\": \"events\",\n  \"version\": \"1.3.5\", \"dependencies\": { \"koa\": \"2.0.0\" }\n}\n" > package.json'
rc=$(run)
[ "$rc" != 0 ] && [ "$(head_of)" = "$before" ] && grep -q "相依套件有變" "$W/out.txt" && [ ! -e "$W/reload_calls" ] && ok T12 || { bad T12; cat "$W/out.txt"; }

echo "== T13 同樣那一行只改頂層 version：照常部署"
setup_repo; reset_pm2
push_change "oneline" 'printf "{\n  \"name\": \"events\",\n  \"version\": \"1.3.4\", \"dependencies\": { \"koa\": \"1.0.0\" }\n}\n" > package.json'
git -C "$W/live" pull -q origin master
push_change "ver" 'printf "{\n  \"name\": \"events\",\n  \"version\": \"1.3.5\", \"dependencies\": { \"koa\": \"1.0.0\" }\n}\n" > package.json'
rc=$(run)
calls="$(tr '\n' ' ' < "$W/reload_calls" 2>/dev/null)"
[ "$rc" = 0 ] && [ "$calls" = "1 2 " ] && ok T13 || { bad T13; cat "$W/out.txt"; }

echo "== T14 相依物件裡的 version 欄位有變（不是頂層）：停"
setup_repo; reset_pm2; before="$(head_of)"
push_change "nested" 'sed -i "s/\"koa\": \"1.0.0\"/\"koa\": {\"version\": \"2.0.0\"}/" package.json'
rc=$(run)
[ "$rc" != 0 ] && [ "$(head_of)" = "$before" ] && grep -q "相依套件有變" "$W/out.txt" && ok T14 || { bad T14; cat "$W/out.txt"; }

echo "== T15 新版 package.json 不是合法 JSON：停、正式目錄沒動"
setup_repo; reset_pm2; before="$(head_of)"; push_change "broken" 'echo "{ broken" > package.json'
rc=$(run)
[ "$rc" != 0 ] && [ "$(head_of)" = "$before" ] && grep -q "解析失敗" "$W/out.txt" && [ ! -e "$W/reload_calls" ] && ok T15 || { bad T15; cat "$W/out.txt"; }

echo "== T16 大沈反例 2：新程序 online、pid 換、重啟 +1、站 200（舊的回），但新 pid 沒接連線：停在第一個"
setup_repo; reset_pm2; push_change "code" 'echo j > src/a.js'; touch "$W/new_not_serving"
rc=$(run)
calls="$(tr '\n' ' ' < "$W/reload_calls" 2>/dev/null)"
[ "$rc" != 0 ] && [ "$calls" = "1 " ] && grep -q "換版後不對" "$W/out.txt" && ok T16 || { bad T16; cat "$W/out.txt"; }

echo "== T17 第一個換好、換第二個之前它不接連線了：不換第二個"
setup_repo; reset_pm2; push_change "code" 'echo k > src/a.js'; touch "$W/drop_after"
rc=$(run)
calls="$(tr '\n' ' ' < "$W/reload_calls" 2>/dev/null)"
[ "$rc" != 0 ] && [ "$calls" = "1 " ] && grep -q "換 2 之前" "$W/out.txt" && ok T17 || { bad T17; cat "$W/out.txt"; }

echo "== T18 退回：備份清單多一項（不是固定五項）就在動任何東西之前停"
setup_repo; reset_pm2; push_change "code" 'echo l > src/a.js'; touch "$W/pm2_fail_reload"
rc=$(run); after_head="$(head_of)"
echo "lib/ghost.js" >> "$(ls "$W"/backup/*.tgz.meta)"
do_restore; rr=$?
[ "$rc" != 0 ] && [ "$rr" != 0 ] && [ "$(head_of)" = "$after_head" ] && [ -e "$W/live/lib/built.js" ] && grep -q "不是固定的五項" "$W/restore_out.txt" \
  && ! ls -d "$W/live"/.restore-* >/dev/null 2>&1 && ok T18 || { bad T18; cat "$W/restore_out.txt"; }

echo "== T19 大沈 12/22 反例 1：pid 222 只剩一條舊連線、不接新連線：換 1 之前就停（不能把舊連線算成在服務）"
setup_repo; reset_pm2; push_change "code" 'echo m > src/a.js'; touch "$W/stale_222"
rc=$(run)
[ "$rc" != 0 ] && [ ! -e "$W/reload_calls" ] && grep -q "換 1 之前" "$W/out.txt" && grep -q "程序 2（pid 222）沒有接到探測連線" "$W/out.txt" \
  && ok T19 || { bad T19; cat "$W/out.txt"; }

echo "== T20 大沈 12/22 反例 2：.meta 少最後一項／重複一項：restore 拒絕，HEAD 和現有檔案都沒動"
t20=1
for how in drop dup; do
  setup_repo; reset_pm2; push_change "code" "echo n-$how > src/a.js"; touch "$W/pm2_fail_reload"
  rc=$(run); after_head="$(head_of)"; meta="$(ls "$W"/backup/*.tgz.meta)"
  if [ "$how" = drop ]; then sed -i '$d' "$meta"; else sed -i '$d' "$meta"; sed -n 2p "$meta" >> "$meta"; fi
  snap="$(cd "$W/live" && find lib public node_modules storage -type f | sort | xargs md5sum)"
  do_restore; rr=$?
  if [ "$rc" != 0 ] && [ "$rr" != 0 ] && [ "$(head_of)" = "$after_head" ] && grep -q "不是固定的五項" "$W/restore_out.txt" \
     && [ "$snap" = "$(cd "$W/live" && find lib public node_modules storage -type f | sort | xargs md5sum)" ] \
     && ! ls -d "$W/live"/.restore-* "$W/live"/.replaced-* >/dev/null 2>&1; then :; else t20=0; echo "($how)"; cat "$W/restore_out.txt"; fi
done
[ "$t20" = 1 ] && ok "T20（少一項、重複一項都拒絕）" || bad T20

echo "== T21 大沈 12/22 意見 3：換到一半 mv 失敗：已換的全部換回、git 不動、列出受影響路徑"
if [ "$(id -u)" = 0 ]; then echo "（root 跑 chmod 擋不住，略過）"; else
setup_repo; reset_pm2; push_change "code" 'echo o > src/a.js'; touch "$W/pm2_fail_reload"
rc=$(run); after_head="$(head_of)"
chmod 555 "$W/live/storage"
do_restore; rr=$?
chmod 755 "$W/live/storage"
[ "$rc" != 0 ] && [ "$rr" != 0 ] && [ "$(head_of)" = "$after_head" ] && [ -e "$W/live/lib/built.js" ] \
  && [ -d "$W/live/node_modules/x" ] && [ -e "$W/live/storage/webpack-stats.json" ] && [ -d "$W/live/public/assets" ] \
  && grep -q "已換回 lib" "$W/restore_out.txt" && grep -q "已換回 node_modules" "$W/restore_out.txt" && grep -q "沒有退回成功" "$W/restore_out.txt" \
  && ok T21 || { bad T21; cat "$W/restore_out.txt"; }
fi

echo "== T22 服務端那頭 ss 看不到 pid：沒確認，換 1 之前就停"
setup_repo; reset_pm2; push_change "code" 'echo p > src/a.js'; touch "$W/no_pid"
rc=$(run)
[ "$rc" != 0 ] && [ ! -e "$W/reload_calls" ] && grep -q "換 1 之前" "$W/out.txt" && ok T22 || { bad T22; cat "$W/out.txt"; }

echo "== T23 deploy.sh 備份的路徑（BPATHS）跟 restore.sh 固定的五項（EXPECTED）一模一樣"
a="$(grep -E '^BPATHS=' "$SCRIPT" | sed 's/^BPATHS=//')"; b="$(grep -E '^EXPECTED=' "$(dirname "$SCRIPT")/restore.sh" | sed 's/^EXPECTED=//')"
[ -n "$a" ] && [ "$a" = "$b" ] && ok T23 || { bad T23; echo "deploy: $a"; echo "restore: $b"; }

echo "== T24 大沈 12/22 第三輪反例 1：別的位址的舊連線剛好跟探測同埠號、由 pid 222 接：不能算 222 在服務，換 1 之前就停"
setup_repo; reset_pm2; push_change "code" 'echo q > src/a.js'; touch "$W/same_port_222"
rc=$(run)
[ "$rc" != 0 ] && [ ! -e "$W/reload_calls" ] && grep -q "換 1 之前" "$W/out.txt" && grep -q "程序 2（pid 222）沒有接到探測連線" "$W/out.txt" \
  && ok T24 || { bad T24; cat "$W/out.txt"; }

echo "== T25 服務端位址印成 IPv4 映射 [::ffff:127.0.0.1]：照樣認得、正常換完"
setup_repo; reset_pm2; push_change "code" 'echo r > src/a.js'; touch "$W/v6mapped"
rc=$(run)
calls="$(tr '\n' ' ' < "$W/reload_calls" 2>/dev/null)"
[ "$rc" = 0 ] && [ "$calls" = "1 2 " ] && ok T25 || { bad T25; cat "$W/out.txt"; }

echo "== T26 大沈 12/22 第三輪反例 2：lib 移出成功、放入和搬回都失敗：要報失敗、列出兩份位置，不能說維持原狀"
setup_repo; reset_pm2; push_change "code" 'echo s > src/a.js'; touch "$W/pm2_fail_reload"
rc=$(run); after_head="$(head_of)"
INJECT=1 FAIL_MV='/\.(restore|replaced)-[0-9-]+/lib$' do_restore; rr=$?
[ "$rc" != 0 ] && [ "$rr" != 0 ] && [ "$(head_of)" = "$after_head" ] \
  && grep -q "放入和搬回都失敗" "$W/restore_out.txt" && grep -q "新版在 .*\.replaced-.*/lib" "$W/restore_out.txt" \
  && grep -q "備份版在 .*\.restore-.*/lib" "$W/restore_out.txt" && ! grep -q "沒有退回成功" "$W/restore_out.txt" \
  && grep -q "有東西沒回到退回前" "$W/restore_out.txt" && ls "$W/live"/.replaced-*/lib/built.js >/dev/null 2>&1 \
  && ok T26 || { bad T26; cat "$W/restore_out.txt"; }

echo "== T27 大沈 12/22 第三輪反例 2 後半：git reset 回報失敗但 HEAD 已經動了：要回查、reset 回退回前，五項也換回"
setup_repo; reset_pm2; before="$(git -C "$W/live" rev-parse HEAD)"; push_change "code" 'echo t > src/a.js'; touch "$W/pm2_fail_reload"
rc=$(run); after_head="$(head_of)"
INJECT=1 FAKE_GIT_PARTIAL="$before" do_restore; rr=$?
[ "$rc" != 0 ] && [ "$rr" != 0 ] && [ "$(head_of)" = "$after_head" ] && [ -z "$(git -C "$W/live" status --porcelain --untracked-files=no)" ] \
  && [ -e "$W/live/lib/built.js" ] && grep -q "已把 git 回到" "$W/restore_out.txt" && grep -q "已核對" "$W/restore_out.txt" \
  && ok T27 || { bad T27; cat "$W/restore_out.txt"; echo "HEAD $(head_of) 應為 $after_head"; }

echo "== T28 大沈 12/22 第四輪反例 1：退回前工作樹有未暫存修改（狀態文字同為 M、內容不同）：要在動手前停，修改原封保留"
setup_repo; reset_pm2; push_change "code" 'echo u > src/a.js'; touch "$W/pm2_fail_reload"
rc=$(run); after_head="$(head_of)"
echo "人工改的第二版" > "$W/live/src/a.js"; h1="$(git -C "$W/live" hash-object src/a.js)"
do_restore; rr=$?
[ "$rc" != 0 ] && [ "$rr" != 0 ] && [ "$(head_of)" = "$after_head" ] && [ "$(git -C "$W/live" hash-object src/a.js)" = "$h1" ] \
  && grep -q "未提交的修改" "$W/restore_out.txt" && ! ls -d "$W/live"/.restore-* >/dev/null 2>&1 && [ -e "$W/live/lib/built.js" ] \
  && ok T28 || { bad T28; cat "$W/restore_out.txt"; }

echo "== T29 同上，但修改已暫存（索引不乾淨）：一樣停，索引和工作樹都原封保留"
setup_repo; reset_pm2; push_change "code" 'echo v > src/a.js'; touch "$W/pm2_fail_reload"
rc=$(run); after_head="$(head_of)"
echo "暫存版" > "$W/live/src/a.js"; git -C "$W/live" add src/a.js; echo "工作樹版" > "$W/live/src/a.js"
hi="$(git -C "$W/live" rev-parse :src/a.js)"; hw="$(git -C "$W/live" hash-object src/a.js)"
do_restore; rr=$?
[ "$rc" != 0 ] && [ "$rr" != 0 ] && [ "$(head_of)" = "$after_head" ] && [ "$(git -C "$W/live" rev-parse :src/a.js)" = "$hi" ] \
  && [ "$(git -C "$W/live" hash-object src/a.js)" = "$hw" ] && grep -q "未提交的修改" "$W/restore_out.txt" \
  && ok T29 || { bad T29; cat "$W/restore_out.txt"; }

echo "== T30 大沈 12/22 第四輪反例 2：放入失敗後 git 查詢回 128、輸出空白：不能說「已核對」、不能 reset，要說無法確認並留兩份位置"
setup_repo; reset_pm2; push_change "code" 'echo w > src/a.js'; touch "$W/pm2_fail_reload"
rc=$(run); after_head="$(head_of)"; rm -f "$W/git_query_broken" "$W/git_reset_calls"
INJECT=1 BREAK_GIT_ON_FAIL=1 FAIL_MV='/\.restore-[0-9-]+/lib$' do_restore; rr=$?
rm -f "$W/git_query_broken"
[ "$rc" != 0 ] && [ "$rr" != 0 ] && [ "$(head_of)" = "$after_head" ] && [ ! -e "$W/git_reset_calls" ] \
  && grep -q "無法確認 Git 狀態" "$W/restore_out.txt" && ! grep -q "已核對" "$W/restore_out.txt" \
  && grep -q "備份版在 .*\.restore-" "$W/restore_out.txt" && grep -q "新版在 .*\.replaced-" "$W/restore_out.txt" \
  && grep -q "有東西沒回到退回前" "$W/restore_out.txt" \
  && ok T30 || { bad T30; cat "$W/restore_out.txt"; [ -e "$W/git_reset_calls" ] && echo "reset 被呼叫：$(cat "$W/git_reset_calls")"; }

echo "== T31 外露抽查：SPA 找不到的網址回首頁 HTML 200 → 不算外露、exit 0（12/23 1.4.0 六條誤報）"
setup_repo; reset_pm2; touch "$W/spa_fallback"
rc=$(run)
[ "$rc" = 0 ] && [ "$(grep -c "是 SPA 找不到頁" "$W/out.txt")" = 6 ] && ! grep -q "被服務到了" "$W/out.txt" \
  && ok T31 || { bad T31; cat "$W/out.txt"; }

echo "== T32 外露抽查：/.env 真的回檔案內容（text/plain 200）→ 報外露、exit 非 0；其他 SPA 頁照樣不報"
setup_repo; reset_pm2; touch "$W/spa_fallback" "$W/leak_env"
rc=$(run)
[ "$rc" != 0 ] && grep -q "/.env .*200 text/plain 被服務到了" "$W/out.txt" && [ "$(grep -c "被服務到了" "$W/out.txt")" = 1 ] \
  && ok T32 || { bad T32; cat "$W/out.txt"; }

echo "== T33 外露抽查：回 HTML 但不是本站樣板（沒有 app／site-version 記號）→ 一樣報外露"
setup_repo; reset_pm2; touch "$W/spa_fallback" "$W/leak_html"
rc=$(run)
[ "$rc" != 0 ] && grep -q "/.git/config .*200 text/html 被服務到了" "$W/out.txt" && [ "$(grep -c "被服務到了" "$W/out.txt")" = 1 ] \
  && ok T33 || { bad T33; cat "$W/out.txt"; }

echo ""
echo "結果：PASS $pass、FAIL $failn"
[ "$failn" -eq 0 ]

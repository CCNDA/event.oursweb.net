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
        if p in ("/", "/api/v1/posts", "/sitemap.xml", "/robots.txt"):
            code = 502 if os.path.exists(W + "/site_down") and p == "/" else 200
        else:
            code = 404
        self.send_response(code); self.end_headers(); self.wfile.write(b"x")
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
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
  rm -f "$W/reload_calls" "$W/pm2_fail_reload" "$W/site_down" "$W/pm2_eat_stdin"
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
    EV_WAIT=0 EV_BACKUP_DIR="$W/backup" PM2_BIN="$W/pm2" EV_SKIP_NVM=1 MAKE_FAIL="$W/make_fail" \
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

echo "== T5 build 失敗：exit 非 0、沒 reload、印出退回指令（含 tar）"
setup_repo; reset_pm2; push_change "code" 'echo c > src/a.js'; touch "$W/make_fail"
rc=$(run); rm -f "$W/make_fail"
[ "$rc" != 0 ] && [ ! -e "$W/reload_calls" ] && grep -q "git reset --hard" "$W/out.txt" && grep -q "tar xzf" "$W/out.txt" && ok T5 || { bad T5; cat "$W/out.txt"; }

echo "== T6 只有一個程序 online：不動、停"
setup_repo; reset_pm2 stopped; before="$(head_of)"; push_change "code" 'echo d > src/a.js'
rc=$(run)
[ "$rc" != 0 ] && [ "$(head_of)" = "$before" ] && grep -q "少於 2 個" "$W/out.txt" && ok T6 || { bad T6; cat "$W/out.txt"; }

echo "== T7 第一個程序 reload 後壞掉：停在第一個、不換第二個、印退回"
setup_repo; reset_pm2; push_change "code" 'echo e > src/a.js'; touch "$W/pm2_fail_reload"
rc=$(run)
calls="$(tr '\n' ' ' < "$W/reload_calls" 2>/dev/null)"
[ "$rc" != 0 ] && [ "$calls" = "1 " ] && grep -q "換版後不對" "$W/out.txt" && grep -q "已經換過的程序 id： 1" "$W/out.txt" && ok T7 || { bad T7; cat "$W/out.txt"; }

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

echo ""
echo "結果：PASS $pass、FAIL $failn"
[ "$failn" -eq 0 ]

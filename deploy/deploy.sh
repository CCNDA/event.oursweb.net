#!/usr/bin/env bash
# event.oursweb.net（活動網）部署：從 GitHub 拉 master，備份 → build → pm2 一個一個換版，逐項自我證明
# 用法（vm08，ubuntu）：cd /home/events && ./deploy/deploy.sh
# 票：Asana 1221503519924735（比照書目網、為孩子禱告的 deploy/deploy.sh；熊叔叔 12/15 核准①）
# 步驟照 NAS DD-code/event.oursweb.net/.history/DEPLOY-活動網部署步驟.md（12/2 起草、12/3、12/20 實跑過）
#
# 先知道（詳見部署步驟文件）：
#   - 不能乾淨重裝套件：package.json 的相依、yarn.lock、vendor/ 有變就停，交人工
#     （package.json 解析成 JSON 比，只略過頂層 version；讀不到或解析失敗也停）
#   - build 用主機上 ~/.yarn/bin 的全域 babel、webpack；pm2 也在那裡；node 照 .nvmrc（nvm）
#   - 🔴 不可以 pm2 reload events 一次全換：新程序約 57 秒才聽 port，一次全換會斷約 50 秒。
#     這支一個一個 reload。換每一個之前：其餘程序都 online、pid 是預期的、真的在接連線；
#     換之後：新 pid online、重啟只加 1、新 pid 本身在接連線、站 200，才換下一個（等 EV_WAIT 後最多驗 EV_TRIES 次）。
#     「在接連線」的驗法：cluster 模式 3000 port 是 pm2 主程序在聽，連線輪流分給已經在聽的 worker，
#     所以開幾條閒置連線，用 ss -p 看哪些 pid 拿到（12/22 vm08 實測可行；大沈 12/21 反例 2：只看站 200 可能是舊程序回的）
#   - git pull 之後 src/ 立刻是新的（線上程式大多從 src 即時轉譯），所以 pull、build、換版要連著做完
#   - 備份含 node_modules、lib、public/assets、兩個 webpack stats（不在 git；壞了沒別處拿）；不碰 storage/sessions.sqlite
#     退回用 deploy/restore.sh（備份時複製一份到備份旁）：空目錄解開、核清單、整個換掉，新版多出的檔案不會留著（大沈反例 3）
#   - 不碰資料庫（PostgreSQL 另有每日備份；schema 變更另外處理）
#   - 不設 umask（umask-and-deploy-verify 教訓）
#   - 不用 pgrep -f 找自己的程序（ssh bash -c 的命令列會比對到自己；12/19、12/20 都踩過）
#
# ★ 全部包在 main() 裡再呼叫，是刻意的，不要攤平（pull 會換掉腳本自己，見書目網 deploy.sh 註解）。
#
# 測試用環境變數：EV_ROOT（預設 /home/events）、EV_BASE（預設 http://127.0.0.1）、EV_HOST（預設 event.oursweb.net）、
#                 EV_WAIT（每個程序 reload 後先等幾秒，預設 30）、EV_TRIES（之後最多驗幾次，預設 12）、EV_STEP（間隔秒，預設 10）、
#                 EV_APP_PORT（預設 3000）、SS_BIN（預設 ss）、
#                 EV_BACKUP_DIR（預設 ~/backup）、PM2_BIN（預設 ~/.yarn/bin/pm2）、EV_SKIP_NVM=1（測試機沒有 nvm 時）
set -euo pipefail

ROOT=""; BEFORE=""; MERGED=0; BACKUP=""; RESTORE=""; RELOADED=""
# 腳本自己所在的目錄，要在 pull 之前記下（restore.sh 從這裡複製，跟這支同一版）
SELF_DIR="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
# 備份（也是退回時整個換掉）的路徑；不在 git、壞了沒別處拿。不碰 storage/sessions.sqlite
BPATHS=(lib public/assets node_modules storage/webpack-stats.json storage/webpack-admin-stats.json)
on_exit() {
  local rc=$?
  if [ "$rc" -ne 0 ] && [ "$MERGED" = 1 ]; then
    echo ""
    echo "!! 正式目錄已經更新到新版之後失敗（exit $rc）。要回上一版（照部署步驟文件「退回」），跑這一行："
    # restore.sh：git reset 回舊版，備份在空目錄解開、核對清單，再把上面幾個路徑整個換掉（新版多出的檔案一起移走）
    printf '   bash %q %q %q\n' "$RESTORE" "$ROOT" "$BACKUP"
    echo "   然後一個一個 reload（不要 pm2 reload events）：先看 pm2 ls 的 id，reload 一個、等它 online 且 3000 回應，再換下一個"
    [ -n "$RELOADED" ] && echo "   （這次已經換過的程序 id：$RELOADED）"
  fi
  return "$rc"
}
trap on_exit EXIT

main() {
  ROOT="${EV_ROOT:-/home/events}"
  local BASE="${EV_BASE:-http://127.0.0.1}"
  local H="Host: ${EV_HOST:-event.oursweb.net}"
  local WAIT="${EV_WAIT:-30}"           # reload 後先等幾秒（ecosystem 有 wait_ready，pm2 reload 本身會等 ready）
  local TRIES="${EV_TRIES:-12}"         # 之後最多驗幾次
  local STEP="${EV_STEP:-10}"           # 每次間隔幾秒（30＋11×10＝最多約 140 秒；12/3、12/20 實測 57 秒才聽 port）
  local APP_PORT="${EV_APP_PORT:-3000}"
  local SS="${SS_BIN:-ss}"
  local BDIR="${EV_BACKUP_DIR:-$HOME/backup}"
  local PM2="${PM2_BIN:-$HOME/.yarn/bin/pm2}"
  local fail=0
  cd "$ROOT"
  export PATH="$HOME/.yarn/bin:$PATH"   # babel、webpack、pm2（12/9：沒加 make js 報 babel: No such file）
  if [ "${EV_SKIP_NVM:-0}" != 1 ]; then
    # shellcheck disable=SC1091
    source "$HOME/.nvm/nvm.sh" >/dev/null
    nvm use >/dev/null                  # 照 .nvmrc；非互動 ssh 不 source 的話 pm2 會報 node: No such file（12/9）
  fi

  code() { curl -s -o /dev/null -m 20 -w "%{http_code}" -H "$H" "${BASE}$1" || true; }
  check_ok() { # $1=路徑 $2=允許的碼（| 分隔） $3=說明
    local c; c="$(code "$1")"
    if [[ "|$2|" == *"|$c|"* ]]; then printf 'OK   %-24s -> %s  %s\n' "$1" "$c" "$3"
    else printf '!!   %-24s -> %s（期望 %s）  %s\n' "$1" "$c" "$2" "$3"; fail=1; fi
  }
  # 擋的路徑：4xx／5xx＝擋下。2xx 再看內容：這站是 SPA，找不到的網址一律回首頁 HTML 200（12/23 1.4.0 實跑 6 條全誤報）。
  # 回的是「text/html＋有 <div id=\"app\">＋有頁尾 site-version」＝本站樣板產生的 SPA 頁，不是檔案內容 → 不算外露；
  # 其他 2xx（text/plain、octet-stream、json、沒有樣板記號的 HTML）一律當外露。3xx 照舊當外露。
  # 不比雜湊：SPA 頁每次的 react id、og:url、canonical 都不一樣（12/24 實測同一網址打兩次雜湊就不同）。
  check_blocked() {
    local out c ct f
    f="$(mktemp)"
    out="$(curl -s -o "$f" -m 20 -w '%{http_code} %{content_type}' -H "$H" "${BASE}$1" || true)"
    c="${out%% *}"; ct="${out#"$c"}"; ct="${ct# }"
    case "$c" in
      2??)
        if [[ "$ct" == text/html* ]] && grep -q '<div id="app">' "$f" && grep -q 'class="site-version"' "$f"; then
          printf 'OK   %-24s -> %s 是 SPA 找不到頁（本站樣板），不是檔案內容  %s\n' "$1" "$c" "$2"
        else
          printf '!!   %-24s -> %s %s 被服務到了！  %s\n' "$1" "$c" "${ct:-（沒有 Content-Type）}" "$2"; fail=1
        fi ;;
      3??) printf '!!   %-24s -> %s 被服務到了！  %s\n' "$1" "$c" "$2"; fail=1 ;;
      *)   printf 'OK   %-24s -> %s 已擋下  %s\n' "$1" "$c" "$2" ;;
    esac
    rm -f "$f"
  }
  # pm2 jlist → 「id 狀態 重啟次數」，只列 events
  pm2_rows() { "$PM2" jlist 2>/dev/null | node -e '
    let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const p of JSON.parse(s))
      if(p.name==="events")console.log(p.pm_id,p.pm2_env.status,p.pm2_env.restart_time,p.pid)})'; }
  # 哪些 pid 真的在接連線：開 2×n_online 條閒置連線到 app port，看 ss 是哪些程序拿到。
  # cluster 模式 port 是 pm2 主程序在聽，連線輪流分給「已經在聽」的 worker，還沒聽的拿不到
  # （12/22 vm08 實測：4 條平均分給 2 個 worker）。子 shell 結束連線就關。
  # 只認「我開的探測連線」：大沈 12/22 反例——舊程序留著一條舊連線、已經不接新連線，只看服務端有哪些 pid 會把它算進去。
  # 做法：先用 ss 找出屬於這個子 shell 的探測連線，記下每條的「本機位址:埠 對端位址:埠」；
  # 服務端那頭要「對端＝我的本機、本機＝我的對端」整組位址和埠都相同才算是我的探測，才認那列的 pid。
  # 只比埠會認錯：別的位址剛好用同一個埠號的舊連線（大沈 12/22 第三輪反例 1：10.0.0.2:50001 → PID 101）。
  # IPv4 映射位址（[::ffff:127.0.0.1]:3000）兩邊都先化成 127.0.0.1:3000 再比。
  # 每條探測要剛好對到一列、而且看得到 pid；有沒對到、對到兩列以上、看不到 pid，就什麼都不印＝沒確認，
  # 呼叫的地方會重試、最後停。
  serving_pids() { (
    local i fd me probes n mapped
    n=$((2 * n_online))
    for ((i = 0; i < n; i++)); do exec {fd}<>"/dev/tcp/127.0.0.1/$APP_PORT" || exit 0; done
    sleep 1
    me=$BASHPID
    # 每列「我的本機位址:埠 我的對端位址:埠」
    probes="$("$SS" -Htnp state established "( dport = :$APP_PORT )" 2>/dev/null \
      | awk -v me="pid=$me," 'function nz(s) { sub(/^\[::ffff:/, "", s); sub(/\]:/, ":", s); return s }
          index($0, me) { print nz($3), nz($4) }' | sort -u)"
    [ "$(grep -c . <<< "$probes")" -eq "$n" ] || exit 0
    # 服務端列：對端＝我的本機、本機＝我的對端 → 印「探測 | pid」（看不到 pid 印 -）
    mapped="$("$SS" -Htnp state established "( sport = :$APP_PORT )" 2>/dev/null \
      | PROBES="$probes" awk 'function nz(s) { sub(/^\[::ffff:/, "", s); sub(/\]:/, ":", s); return s }
          BEGIN { m = split(ENVIRON["PROBES"], L, "\n"); for (i = 1; i <= m; i++) if (L[i] != "") want[L[i]] = 1 }
          { key = nz($4) " " nz($3)
            if (key in want) print key "|" (match($0, /pid=[0-9]+/) ? substr($0, RSTART + 4, RLENGTH - 4) : "-") }')"
    # 剛好 n 列、n 條探測各一列（沒有重複對到）、每列都有 pid
    [ "$(grep -c . <<< "$mapped")" -eq "$n" ] || exit 0
    [ "$(cut -d"|" -f1 <<< "$mapped" | sort -u | grep -c .)" -eq "$n" ] || exit 0
    grep -q '|-$' <<< "$mapped" && exit 0
    cut -d"|" -f2 <<< "$mapped" | sort -u
  ) }

  echo "===== 部署前狀態 ====="
  BEFORE="$(git rev-parse HEAD)"
  echo "HEAD    = ${BEFORE:0:7}  VERSION = $(cat VERSION 2>/dev/null || echo 無)  node $(node -v)"
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "!! 主機工作區有未提交的修改，停止部署："; git status --short --untracked-files=no; exit 1
  fi

  echo ""
  echo "===== 必要的本機檔案（pull 不會帶來）====="
  local missing=0 f
  for f in config/production.json node_modules storage/sessions.sqlite "$PM2" "$SELF_DIR/restore.sh"; do
    if [ -e "$f" ]; then echo "OK   $f"; else echo "缺少 $f"; missing=1; fi
  done
  command -v babel >/dev/null && command -v webpack >/dev/null || { echo "缺少全域 babel／webpack（~/.yarn/bin）"; missing=1; }
  [ "$missing" -eq 0 ] || { echo "!! 缺檔，停止"; exit 1; }

  echo ""
  echo "===== pm2 目前 ====="
  local rows; rows="$(pm2_rows)"
  echo "$rows"
  # 只換 online 的（stopped／errored 的不碰，免得 merge 之後才因為它換不起來而停；小布 12/20 審）
  rows="$(echo "$rows" | awk '$2=="online"')"
  local n_online; n_online="$(echo "$rows" | grep -c . || true)"
  if [ "$n_online" -lt 2 ]; then
    echo "!! events 線上程序少於 2 個（$n_online），一個一個換會斷線，停止（先查 pm2）"; exit 1
  fi

  echo ""
  echo "===== git fetch ====="
  git fetch origin master
  local AFTER; AFTER="$(git rev-parse FETCH_HEAD)"
  if [ "$BEFORE" = "$AFTER" ]; then
    echo "(沒有新 commit，只做線上抽查)"
  else
    if ! git merge-base --is-ancestor "$BEFORE" "$AFTER"; then
      echo "!! 主機 HEAD 不在 origin/master 歷史裡（不能 fast-forward），停止"; exit 1
    fi
    echo "新 commit："; git log --oneline "$BEFORE..$AFTER"
    echo ""; git diff --stat "$BEFORE" "$AFTER" | tail -15

    # 相依有變就停：yarn.lock、vendor/ 任何變動；package.json 解析成 JSON 後，拿掉頂層 version 還有任何不同。
    # 不再一行一行 grep：同一行 "version":"1","dependencies":{...} 一起改會漏（大沈 12/21 反例 1）。
    # 讀差異、取檔、解析任何一步失敗都停（不用 || true 吞掉）。
    local deps pjdir pj
    deps="$(git diff --name-only "$BEFORE" "$AFTER" -- yarn.lock vendor/)" \
      || { echo "!! 讀不到 yarn.lock／vendor/ 的差異（git diff 失敗），停止。正式目錄沒有動。"; exit 1; }
    pjdir="$(mktemp -d)"
    git show "$BEFORE:package.json" > "$pjdir/old.json" && git show "$AFTER:package.json" > "$pjdir/new.json" \
      || { rm -rf "$pjdir"; echo "!! 讀不到新舊 package.json，停止。正式目錄沒有動。"; exit 1; }
    pj="$(node -e '
      const fs = require("fs");
      const [a, b] = process.argv.slice(1).map(f => JSON.parse(fs.readFileSync(f, "utf8")));
      for (const o of [a, b]) {
        if (o === null || typeof o !== "object" || Array.isArray(o)) throw new Error("package.json 不是物件");
        delete o.version;
      }
      console.log(JSON.stringify(a) === JSON.stringify(b) ? "same" : "diff");
    ' "$pjdir/old.json" "$pjdir/new.json")" \
      || { rm -rf "$pjdir"; echo "!! package.json 解析失敗，停止。正式目錄沒有動。"; exit 1; }
    rm -rf "$pjdir"
    case "$pj" in
      same) ;;
      diff) deps="$deps package.json" ;;
      *) echo "!! package.json 比對結果不明（$pj），停止。正式目錄沒有動。"; exit 1 ;;
    esac
    if [ -n "${deps// /}" ]; then
      echo "!! 相依套件有變（$deps），這支不處理（正式機不能乾淨重裝，見部署步驟第 1 個坑、3-1），停止。正式目錄沒有動。"
      exit 1
    fi

    echo ""
    echo "===== 備份 build 產出與套件（正式目錄還沒動）====="
    mkdir -p "$BDIR"
    BACKUP="$BDIR/events-code-$(date +%Y%m%d-%H%M%S).tgz"
    nice -n 19 tar czf "$BACKUP" -C "$ROOT" "${BPATHS[@]}"
    # 清單（第一行舊版 commit、之後每行一個備份路徑）＋退回腳本副本，跟備份放一起：
    # 退回會 git reset 到舊版，舊版裡不一定有 restore.sh，所以先複製出來（大沈 12/21 反例 3）
    { echo "$BEFORE"; printf '%s\n' "${BPATHS[@]}"; } > "$BACKUP.meta"
    RESTORE="${BACKUP%.tgz}.restore.sh"
    cp "$SELF_DIR/restore.sh" "$RESTORE"
    ls -l "$BACKUP" "$BACKUP.meta" "$RESTORE"
    echo "舊版 $BEFORE"

    echo ""
    echo "===== 更新正式目錄＋build（連著做，中間不要停）====="
    git merge --ff-only "$AFTER"
    MERGED=1
    make build > "$ROOT/storage/deploy-build.log" 2>&1 || { echo "!! make build 失敗（log：storage/deploy-build.log 最後幾行如下）。src 已經是新版（線上程式從 src 即時轉譯，舊程序可能已讀到新 src），請立刻照下面退回"; tail -20 "$ROOT/storage/deploy-build.log"; exit 1; }
    echo "build OK（log：storage/deploy-build.log）"

    echo ""
    echo "===== pm2 一個一個換版 ====="
    # 每個程序：換之前，確認「其餘」程序都 online、pid 是預期的、而且真的在接連線；
    # 換之後，確認「這個新程序本身」online、pid 換了、重啟只加 1、而且真的在接連線，站也 200。
    # 只看首頁 200 不夠：200 可能是舊程序回的（大沈 12/21 反例 2）。
    # expect：每列「id pid」，記每個程序現在應該是哪個 pid（換完一個就更新）
    local id st rc pid new_st new_rc new_pid c sp try good expect oid opid cur
    expect="$(echo "$rows" | awk '{print $1, $4}')"
    while read -r id st rc pid; do
      [ -z "$id" ] && continue
      # 其餘程序都 online、pid 對、而且接到我的探測連線；沒確認就隔 STEP 秒重試，最多 TRIES 次，仍不行才停（大沈 12/22）
      local why=""
      for ((try = 1; try <= TRIES; try++)); do
        cur="$(pm2_rows)"; sp="$(serving_pids)"; why=""
        while read -r oid opid; do
          [ "$oid" = "$id" ] && continue
          if ! echo "$cur" | awk -v i="$oid" -v p="$opid" '$1==i && $2=="online" && $4==p {f=1} END{exit !f}'; then
            why="程序 $oid 不是 online 或 pid 不是 $opid（現在：$(echo "$cur" | awk -v i="$oid" '$1==i' | tr '\n' ' ')）"; break
          fi
          if ! grep -qx "$opid" <<< "$sp"; then
            why="程序 $oid（pid $opid）沒有接到探測連線（接到的 pid：$(echo $sp)），換了可能沒人服務"; break
          fi
        done <<< "$expect"
        [ -z "$why" ] && break
        [ "$try" -lt "$TRIES" ] && sleep "$STEP"
      done
      if [ -n "$why" ]; then
        echo "!! 換 $id 之前：$why；驗了 $TRIES 次都不行，不換，停止"; exit 1
      fi
      echo "-- reload $id（換前 $st、重啟 $rc 次、pid $pid；其餘程序都在接連線），等 ${WAIT} 秒後最多驗 ${TRIES} 次"
      "$PM2" reload "$id" </dev/null >/dev/null   # </dev/null：pm2 讀了 stdin 會吃掉迴圈剩下的列，第二個就不換（小布 12/20 審）
      RELOADED="$RELOADED $id"
      sleep "$WAIT"
      good=0
      for ((try = 1; try <= TRIES; try++)); do
        new_st=""; new_rc=0; new_pid=""
        read -r new_st new_rc new_pid < <(pm2_rows | awk -v i="$id" '$1==i{print $2, $3, $4}') || true
        sp="$(serving_pids)"; c="$(code /)"
        if [ "$new_st" = online ] && [ -n "$new_pid" ] && [ "$new_pid" != "$pid" ] && [ "$new_rc" -eq $((rc + 1)) ] \
           && grep -qx "$new_pid" <<< "$sp" && [ "$c" = 200 ]; then good=1; break; fi
        [ "$try" -lt "$TRIES" ] && sleep "$STEP"
      done
      if [ "$good" != 1 ]; then
        echo "!! 程序 $id 換版後不對（狀態 ${new_st:-?}、重啟 $new_rc 次〔換前 $rc〕、pid ${new_pid:-?}〔換前 $pid〕、接連線的 pid：$(echo $sp)、站 $c），停止"; exit 1
      fi
      expect="$(echo "$expect" | awk -v i="$id" -v p="$new_pid" '$1==i{$2=p} {print}')"
      echo "   OK：online、重啟 $new_rc 次、pid $new_pid 有在接連線、站 200"
    done <<< "$rows"
    local n_done; n_done="$(echo $RELOADED | wc -w)"
    if [ "$n_done" -ne "$n_online" ]; then
      echo "!! 應換 $n_online 個程序，實際只換了 $n_done 個（$RELOADED），停止；請看 pm2 ls、照退回處理"; exit 1
    fi
    # 全部換完再驗一次：每個程序都是換過的新 pid、online、在接連線（最後一個換完之後，前面的也要還在）
    local bad=""
    for ((try = 1; try <= TRIES; try++)); do
      cur="$(pm2_rows)"; sp="$(serving_pids)"; bad=""
      while read -r oid opid; do
        if ! echo "$cur" | awk -v i="$oid" -v p="$opid" '$1==i && $2=="online" && $4==p {f=1} END{exit !f}' || ! grep -qx "$opid" <<< "$sp"; then
          bad="程序 $oid（應為 pid $opid）"; break
        fi
      done <<< "$expect"
      [ -z "$bad" ] && break
      [ "$try" -lt "$TRIES" ] && sleep "$STEP"
    done
    if [ -n "$bad" ]; then
      echo "!! 換完後 $bad 不在線或沒接到探測連線（接到的 pid：$(echo $sp)），驗了 $TRIES 次，停止；請看 pm2 ls"; exit 1
    fi
    echo "全部換完：每個程序都是新 pid、在接連線"
  fi
  echo "HEAD    : ${BEFORE:0:7} -> $(git rev-parse --short HEAD)  VERSION = $(cat VERSION)"

  echo ""
  echo "===== 線上抽查 ====="
  check_ok      "/"                    "200"  "首頁"
  check_ok      "/api/v1/posts"        "200"  "API＋資料庫"
  check_ok      "/sitemap.xml"         "200"  "網站地圖"
  check_ok      "/robots.txt"          "200"  "robots"
  check_blocked "/.git/config"                "版控目錄"
  check_blocked "/config/production.json"     "設定（含資料庫帳密）"
  check_blocked "/storage/sessions.sqlite"    "登入狀態"
  check_blocked "/r2.env"                     "R2 金鑰"
  check_blocked "/.env"                       "環境變數"
  check_blocked "/storage/deploy-build.log"   "這支產生的 build log"

  echo ""
  echo "===== pm2 錯誤 log（換版後新增，排除已知的 favicon、deprecation）====="
  local errs
  errs="$("$PM2" logs events --err --lines 40 --nostream 2>/dev/null | grep -v -E 'favicon|DeprecationWarning|trace-deprecation|^\s*$|\.log last' || true)"
  if [ -n "$errs" ]; then echo "$errs" | tail -15; echo "（上面有沒有換版後的新錯誤請人看一眼）"; else echo "沒有"; fi

  if [ "$fail" -ne 0 ]; then
    echo ""; echo "!! 抽查有失敗項"; exit 1
  fi
  echo ""
  echo "===== 部署完成 ====="
  if [ -n "$BACKUP" ]; then echo "備份：$BACKUP（留著，確認沒問題再清）"; fi   # 不能寫成 [ ] && ：沒備份時會讓整支回 1（測試 T1 抓到）
}

main "$@"

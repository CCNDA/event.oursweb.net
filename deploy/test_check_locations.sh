#!/usr/bin/env bash
# deploy/check-locations.sh 的離線測試：假 psql（照 $W/out、$W/rc 回應），不連任何資料庫
# 用法：bash deploy/test_check_locations.sh deploy/check-locations.sh
# SQL 本身對真的 PostGIS 測：tests/locations-pg-test.js（專用的空測試庫）
set -uo pipefail
SCRIPT="$(readlink -f "$1")"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
pass=0; failn=0
ok()  { echo "PASS $1"; pass=$((pass+1)); }
bad() { echo "FAIL $1"; failn=$((failn+1)); }

# 腳本找 $here/sql/check_locations.sql；複製到暫存資料夾，旁邊放假 psql
mkdir -p "$W/d/sql" "$W/bin"
cp "$SCRIPT" "$W/d/check-locations.sh"
: > "$W/d/sql/check_locations.sql"
cat > "$W/bin/psql" <<'SH'
#!/usr/bin/env bash
W="$(dirname "$(dirname "$0")")"
printf '%s' "$*" > "$W/args"
cat "$W/out" 2>/dev/null
cat "$W/err" >&2 2>/dev/null
exit "$(cat "$W/rc" 2>/dev/null || echo 0)"
SH
chmod +x "$W/bin/psql" "$W/d/check-locations.sh"

run() { # $1=psql 輸出 $2=psql 結束碼 $3...=參數
  printf '%s' "$1" > "$W/out"; echo "$2" > "$W/rc"; shift 2
  OUT="$(PATH="$W/bin:$PATH" "$W/d/check-locations.sh" "$@" 2>&1)"; RC=$?
}

run $'0|0|0|0|0|0|0\n' 0
[[ $RC -eq 0 && "$OUT" == *"OK locations missing=0 dup=0 mismatch=0 extra=0 null_geom=0 srid_other=0 no_index=0"* ]] && ok "T1 全 0 → OK、結束碼 0" || bad "T1 rc=$RC out=$OUT"

run $'12|0|3|0|0|0|0\n' 0
[[ $RC -eq 1 && "$OUT" == *"🔴 locations missing=12 dup=0 mismatch=3"* ]] && ok "T2 有缺 → 🔴、結束碼 1、數字照欄位" || bad "T2 rc=$RC out=$OUT"

t3=0
for i in 1 2 3 4 5 6 7; do
  v=(0 0 0 0 0 0 0); v[$((i-1))]=1
  run "$(IFS='|'; echo "${v[*]}")"$'\n' 0
  [[ $RC -eq 1 ]] || { bad "T3 第 $i 欄=1 沒判 🔴（rc=$RC）"; t3=1; }
done
[[ $t3 -eq 0 ]] && ok "T3 七欄任一不是 0 都判 🔴"

run '' 2
[[ $RC -eq 2 && "$OUT" == *"🔴 locations 檢查失敗"* ]] && ok "T4 連不上 → 🔴 檢查失敗、結束碼 2" || bad "T4 rc=$RC out=$OUT"

run $'ERROR: something\n' 0
[[ $RC -eq 2 && "$OUT" == *"檢查失敗"* ]] && ok "T5 輸出不是 7 個數字 → 當失敗、不當 OK" || bad "T5 rc=$RC out=$OUT"

run $'0|0|0|0|0|0|0\n' 3
[[ $RC -eq 2 ]] && ok "T6 有數字但 psql 結束碼非 0 → 失敗" || bad "T6 rc=$RC out=$OUT"

rm -f "$W/args"; run $'0|0|0|0|0|0|0\n' 0 'event; drop'
[[ $RC -eq 2 && "$OUT" == *"不合規"* && ! -e "$W/args" ]] && ok "T7 資料庫名不合規 → 不呼叫 psql、結束碼 2" || bad "T7 rc=$RC out=$OUT"

rm -f "$W/args"; run $'0|0|0|0|0|0|0\n' 0
grep -q -- '-d event ' "$W/args" && grep -q -- ' -w ' "$W/args" && ok "T8 預設庫 event、-w 不問密碼" || bad "T8 args=$(cat "$W/args" 2>/dev/null)"

run $'0|0|0|0|0|0|0\n' 0 my_db
grep -q -- '-d my_db ' "$W/args" && ok "T9 指定庫名照傳" || bad "T9 args=$(cat "$W/args")"

printf '\npsql: error: connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed: fe_sendauth: no password supplied\nsecond line\n' > "$W/err"
run '' 2
rm -f "$W/err"
[[ $RC -eq 2 && "$OUT" == *"：psql: error: connection to server"*"no password supplied"* && "$OUT" != *"second line"* ]] && ok "T10 失敗時把 psql 第一行錯誤寫進輸出（只一行）" || bad "T10 rc=$RC out=$OUT"

echo "== $pass 過、$failn 失敗"
[[ $failn -eq 0 ]]

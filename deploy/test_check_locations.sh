#!/usr/bin/env bash
# deploy/check-locations.sh 的離線測試：假 psql（照 $W/out、$W/rc 回應），不連任何資料庫
# 用法：bash deploy/test_check_locations.sh deploy/check-locations.sh
# 另外：設 PGTEST_DB（＋PGHOST／PGPORT）時，再對那個 PostGIS 庫實跑 SQL 偵測（只在測試庫用：會暫時改資料再改回）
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

run $'0|0|0|0|0|0\n' 0
[[ $RC -eq 0 && "$OUT" == *"OK locations missing=0 dup=0 mismatch=0 orphan=0 deleted_post=0 srid_other=0"* ]] && ok "T1 全 0 → OK、結束碼 0" || bad "T1 rc=$RC out=$OUT"

run $'12|0|3|0|0|0\n' 0
[[ $RC -eq 1 && "$OUT" == *"🔴 locations missing=12 dup=0 mismatch=3"* ]] && ok "T2 有缺 → 🔴、結束碼 1、數字照欄位" || bad "T2 rc=$RC out=$OUT"

t3=0
for i in 1 2 3 4 5 6; do
  v=(0 0 0 0 0 0); v[$((i-1))]=1
  run "$(IFS='|'; echo "${v[*]}")"$'\n' 0
  [[ $RC -eq 1 ]] || { bad "T3 第 $i 欄=1 沒判 🔴（rc=$RC）"; t3=1; }
done
[[ $t3 -eq 0 ]] && ok "T3 六欄任一不是 0 都判 🔴"

run '' 2
[[ $RC -eq 2 && "$OUT" == *"🔴 locations 檢查失敗"* ]] && ok "T4 連不上 → 🔴 檢查失敗、結束碼 2" || bad "T4 rc=$RC out=$OUT"

run $'ERROR: something\n' 0
[[ $RC -eq 2 && "$OUT" == *"檢查失敗"* ]] && ok "T5 輸出不是 6 個數字 → 當失敗、不當 OK" || bad "T5 rc=$RC out=$OUT"

run $'0|0|0|0|0|0\n' 3
[[ $RC -eq 2 ]] && ok "T6 有數字但 psql 結束碼非 0 → 失敗" || bad "T6 rc=$RC out=$OUT"

rm -f "$W/args"; run $'0|0|0|0|0|0\n' 0 'event; drop'
[[ $RC -eq 2 && "$OUT" == *"不合規"* && ! -e "$W/args" ]] && ok "T7 資料庫名不合規 → 不呼叫 psql、結束碼 2" || bad "T7 rc=$RC out=$OUT"

rm -f "$W/args"; run $'0|0|0|0|0|0\n' 0
grep -q -- '-d event ' "$W/args" && grep -q -- ' -w ' "$W/args" && ok "T8 預設庫 event、-w 不問密碼" || bad "T8 args=$(cat "$W/args" 2>/dev/null)"

run $'0|0|0|0|0|0\n' 0 my_db
grep -q -- '-d my_db ' "$W/args" && ok "T9 指定庫名照傳" || bad "T9 args=$(cat "$W/args")"

printf '\npsql: error: connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed: fe_sendauth: no password supplied\nsecond line\n' > "$W/err"
run '' 2
rm -f "$W/err"
[[ $RC -eq 2 && "$OUT" == *"：psql: error: connection to server"*"no password supplied"* && "$OUT" != *"second line"* ]] && ok "T10 失敗時把 psql 第一行錯誤寫進輸出（只一行）" || bad "T10 rc=$RC out=$OUT"

# 實跑 SQL 偵測（選用）
if [[ -n "${PGTEST_DB:-}" ]]; then
  REAL="$(readlink -f "$(dirname "$SCRIPT")/sql/check_locations.sql")"
  q() { psql -X -q -A -t -d "$PGTEST_DB" -c "$1"; }
  line() { psql -X -q -A -t -d "$PGTEST_DB" -f "$REAL" | grep -E '^[0-9]+(\|[0-9]+){5}$'; }
  base="$(line)"
  pid="$(q 'select min(post_id) from locations')"
  q "update posts set lat = lat + 0.01 where id = $pid"; l="$(line)"; q "update posts set lat = lat - 0.01 where id = $pid"
  [[ "$(cut -d'|' -f3 <<<"$l")" -ge 1 ]] && ok "R1 活動改位置沒同步 → mismatch" || bad "R1 $l"
  old="$(q "select lat || ',' || lng from posts where id = $pid")"
  q "update posts set lat = null, lng = null where id = $pid"; l="$(line)"; q "update posts set lat = split_part('$old', ',', 1)::double precision, lng = split_part('$old', ',', 2)::double precision where id = $pid"
  [[ "$(cut -d'|' -f3 <<<"$l")" -ge 1 ]] && ok "R1b 活動清空位置、locations 還在 → mismatch" || bad "R1b $l"
  q "update posts set lat = 0, lng = 0 where id = $pid"; l="$(line)"; q "update posts set lat = split_part('$old', ',', 1)::double precision, lng = split_part('$old', ',', 2)::double precision where id = $pid"
  [[ "$(cut -d'|' -f3 <<<"$l")" -ge 1 ]] && ok "R1c 活動改成 (0,0)、locations 還在 → mismatch" || bad "R1c $l"
  q "update posts set deleted_at = now() where id = $pid"; l="$(line)"; q "update posts set deleted_at = null where id = $pid"
  [[ "$(cut -d'|' -f5 <<<"$l")" -ge 1 ]] && ok "R2 活動已刪 locations 還在 → deleted_post" || bad "R2 $l"
  q "insert into locations (post_id, geometry, created_at, updated_at) values (999999999, ST_SetSRID(ST_MakePoint(121, 25), 4326), now(), now())"
  l="$(line)"; q "delete from locations where post_id = 999999999"
  [[ "$(cut -d'|' -f4 <<<"$l")" -ge 1 ]] && ok "R3 指到不存在的活動 → orphan" || bad "R3 $l"
  [[ "$(line)" == "$base" ]] && ok "R4 改回後跟開始一樣" || bad "R4 $(line) vs $base"
fi

echo "== $pass 過、$failn 失敗"
[[ $failn -eq 0 ]]

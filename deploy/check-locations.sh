#!/usr/bin/env bash
# 活動網：每日核對 locations（附近清單只查這張表），只讀。Asana 1221800654139652
#
# 用法：deploy/check-locations.sh [資料庫名]   （預設 event）
#   連線照 psql 慣例：PGHOST／PGPORT／PGUSER 環境變數，密碼放 ~/.pgpass（600），本程式不讀也不印密碼。
#   例（vm08 排程，每天 07:10）：10 7 * * * cd /home/events && deploy/check-locations.sh >> ~/check-locations.log 2>&1
#   裝前先用 env -i HOME=$HOME PATH=/usr/bin:/bin 模擬 cron 跑一次（走 socket 時 ~/.pgpass 主機欄寫 localhost）。
#   誰讀：小芯每小時 :51 巡檢讀 ~/check-locations.log 最後一行（🔴／超過 26 小時沒新的一行就叫醒）。
#
# 輸出一行：
#   OK  locations missing=0 dup=0 mismatch=0 extra=0 null_geom=0 srid_other=0 no_index=0
#   🔴  locations missing=12 ...（任一項不是 0）
# 結束碼：0 全部 0；1 有不是 0 的項目；2 連不上或查詢失敗（輸出「🔴 locations 檢查失敗」）
set -uo pipefail

db="${1:-event}"
if [[ ! "$db" =~ ^[A-Za-z0-9_]+$ ]]; then
  echo "🔴 locations 檢查失敗：資料庫名不合規"
  exit 2
fi
here="$(cd -P -- "$(dirname -- "$0")" && pwd)"
sql="$here/sql/check_locations.sql"
ts="$(date '+%Y-%m-%d %H:%M:%S %z')"

errf="$(mktemp)"; trap 'rm -f "$errf"' EXIT
out="$(psql -X -q -A -t -w -d "$db" -f "$sql" 2>"$errf")"
rc=$?
line="$(printf '%s\n' "$out" | grep -E '^[0-9]+(\|[0-9]+){6}$' | tail -n 1)"
if [[ $rc -ne 0 || -z "$line" ]]; then
  # psql 第一行錯誤一起寫進 log（psql 錯誤訊息不含密碼；只取 200 字、去掉換行）
  first="$(grep -m 1 -v '^[[:space:]]*$' "$errf" | tr -d '\r' | cut -c1-200)"
  echo "$ts 🔴 locations 檢查失敗（psql 結束碼 $rc）${first:+：$first}"
  exit 2
fi

IFS='|' read -r missing dup mismatch extra null_geom srid_other no_index <<< "$line"
summary="missing=$missing dup=$dup mismatch=$mismatch extra=$extra null_geom=$null_geom srid_other=$srid_other no_index=$no_index"
if [[ "$line" == "0|0|0|0|0|0|0" ]]; then
  echo "$ts OK locations $summary"
  exit 0
fi
echo "$ts 🔴 locations $summary"
exit 1

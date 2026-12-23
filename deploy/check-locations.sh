#!/usr/bin/env bash
# 活動網：每日核對 locations（附近清單只查這張表），只讀。Asana 1221800654139652
#
# 用法：deploy/check-locations.sh [資料庫名]   （預設 event）
#   連線照 psql 慣例：PGHOST／PGPORT／PGUSER 環境變數，密碼放 ~/.pgpass（600），本程式不讀也不印密碼。
#   例（vm08 排程，每天 07:10）：10 7 * * * cd /home/events && deploy/check-locations.sh >> ~/check-locations.log 2>&1
#
# 輸出一行：
#   OK  locations missing=0 dup=0 mismatch=0 orphan=0 deleted_post=0 srid_other=0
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

out="$(psql -X -q -A -t -w -d "$db" -f "$sql" 2>/dev/null)"
rc=$?
line="$(printf '%s\n' "$out" | grep -E '^[0-9]+(\|[0-9]+){5}$' | tail -n 1)"
if [[ $rc -ne 0 || -z "$line" ]]; then
  echo "$ts 🔴 locations 檢查失敗（psql 結束碼 $rc）"
  exit 2
fi

IFS='|' read -r missing dup mismatch orphan deleted_post srid_other <<< "$line"
summary="missing=$missing dup=$dup mismatch=$mismatch orphan=$orphan deleted_post=$deleted_post srid_other=$srid_other"
if [[ "$line" == "0|0|0|0|0|0" ]]; then
  echo "$ts OK locations $summary"
  exit 0
fi
echo "$ts 🔴 locations $summary"
exit 1

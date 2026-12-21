#!/usr/bin/env bash
# 活動網退回：git 回到舊版，build 產出與套件從備份「在空目錄解開、核清單、整個換掉」
# 用法：bash <備份>.restore.sh <正式目錄> <備份 .tgz>
#   deploy.sh 失敗時會印出完整那一行；備份旁的 .restore.sh 是部署當下複製的（舊版 commit 裡不一定有這支）
# 讀 <備份 .tgz>.meta：第一行舊版 commit，之後每行一個備份路徑（deploy.sh 寫的）
# 為什麼不直接 tar xzf 到正式目錄：解開只會蓋檔，新版多出的檔案（例如 lib/ 新檔）會留著（大沈 12/21 反例 3）
# 換下來的新版路徑移到 <正式目錄>/.replaced-<時間>/ 留著查，確認沒問題再刪（node_modules 很大）
# 不碰 storage/sessions.sqlite、config/、資料庫；不 reload pm2（照 deploy.sh 印的一個一個換）
set -euo pipefail

[ $# -eq 2 ] || { echo "用法：bash $0 <正式目錄> <備份 .tgz>"; exit 2; }
ROOT="$(cd "$1" && pwd)"; BK="$2"; META="$2.meta"
[ -f "$BK" ] || { echo "!! 找不到備份 $BK"; exit 1; }
[ -f "$META" ] || { echo "!! 找不到清單 $META"; exit 1; }
BEFORE="$(head -n 1 "$META")"
mapfile -t PATHS < <(tail -n +2 "$META" | grep .)
[ "${#PATHS[@]}" -gt 0 ] || { echo "!! 清單裡沒有路徑"; exit 1; }
for p in "${PATHS[@]}"; do
  case "$p" in /*|*..*) echo "!! 清單路徑不合法：$p"; exit 1 ;; esac
done
git -C "$ROOT" cat-file -e "$BEFORE^{commit}" || { echo "!! 舊版 commit $BEFORE 不存在"; exit 1; }

TS="$(date +%Y%m%d-%H%M%S)"
NEW="$ROOT/.restore-$TS"; BAD="$ROOT/.replaced-$TS"
mkdir "$NEW"
echo "== 在空目錄解開備份：$NEW"
tar xzf "$BK" -C "$NEW"

# 核清單：解開出來的檔案（不含目錄）要跟 tar 裡列的一模一樣；清單上每個路徑都要在
if ! diff <(tar tzf "$BK" | grep -v '/$' | sed 's#^\./##' | sort) \
          <(cd "$NEW" && find . ! -type d | sed 's#^\./##' | sort) >/dev/null; then
  echo "!! 解開的檔案跟備份清單不合，停止（正式目錄沒動；$NEW 留著查）"; exit 1
fi
for p in "${PATHS[@]}"; do
  [ -e "$NEW/$p" ] || { echo "!! 備份裡沒有 $p，停止（正式目錄沒動）"; exit 1; }
done
echo "OK   清單相符（$(tar tzf "$BK" | grep -vc '/$') 個檔案）"

echo "== git 回到舊版 ${BEFORE:0:12}"
git -C "$ROOT" reset --hard "$BEFORE"

echo "== 換掉 ${PATHS[*]}（新版的移到 $BAD）"
mkdir "$BAD"
for p in "${PATHS[@]}"; do
  if [ -e "$ROOT/$p" ] || [ -L "$ROOT/$p" ]; then
    mkdir -p "$BAD/$(dirname "$p")"
    mv "$ROOT/$p" "$BAD/$p"
  fi
  mkdir -p "$ROOT/$(dirname "$p")"
  mv "$NEW/$p" "$ROOT/$p"
done
rm -rf "$NEW"

echo ""
echo "退回完成：HEAD $(git -C "$ROOT" rev-parse --short HEAD)，${PATHS[*]} 已換回備份的內容"
echo "換下來的新版在 $BAD（確認沒問題再刪）"
echo "接著一個一個 reload（不要 pm2 reload events）：pm2 ls 看 id，reload 一個、等它 online 且 3000 回應，再換下一個"

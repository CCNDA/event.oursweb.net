#!/usr/bin/env bash
# 活動網退回：build 產出與套件從備份「在空目錄解開、核清單、整個換掉」，再把 git 回到舊版
# 用法：bash <備份>.restore.sh <正式目錄> <備份 .tgz>
#   deploy.sh 失敗時會印出完整那一行；備份旁的 .restore.sh 是部署當下複製的（舊版 commit 裡不一定有這支）
# 讀 <備份 .tgz>.meta：第一行舊版 commit，之後每行一個備份路徑（deploy.sh 寫的）
# 為什麼不直接 tar xzf 到正式目錄：解開只會蓋檔，新版多出的檔案（例如 lib/ 新檔）會留著（大沈 12/21 反例 3）
# 換下來的新版路徑移到 <正式目錄>/.replaced-<時間>/ 留著查，確認沒問題再刪（node_modules 很大）
# 不碰 storage/sessions.sqlite、config/、資料庫；不 reload pm2（照 deploy.sh 印的一個一個換）
#
# 大沈 12/22 複審：
#  - .meta 只是「deploy.sh 寫的清單」，不能拿它當標準：要跟這裡固定的五項一模一樣（不能缺、不能重複、不能多），不對就在動任何東西之前停
#  - 換的時候兩次 mv 之間有極短的缺檔；任何一步失敗就把已經換的全部換回去、git 也回到退回前，列出受影響的路徑
# 大沈 12/22 第四輪：
#  - 狀態文字（git status --porcelain）相同不代表內容相同 → 不再拿它當「原狀」；改成動手前就要求索引、工作樹乾淨，
#    不乾淨就停（未提交的修改原封不動），所以之後 reset --hard 回退回前的 HEAD 不會抹掉任何人的修改
#  - git 查詢本身失敗（例如回 128、輸出空白）不能當成「跟原本一樣」，也不能因此 reset：一律說「無法確認 Git 狀態，請人工核對」
set -euo pipefail

# 回 0＝HEAD 是 $1 而且索引、工作樹都乾淨；1＝確定不是；2＝git 查不到（不能下結論）
git_state() {
  local h a b
  h="$(git -C "$ROOT" rev-parse --verify -q HEAD 2>/dev/null)" || return 2
  [ -n "$h" ] || return 2
  git -C "$ROOT" diff --quiet 2>/dev/null; a=$?
  git -C "$ROOT" diff --cached --quiet 2>/dev/null; b=$?
  { [ "$a" -gt 1 ] || [ "$b" -gt 1 ]; } && return 2
  [ "$h" = "$1" ] && [ "$a" = 0 ] && [ "$b" = 0 ] && return 0
  return 1
}

# 跟 deploy.sh 的 BPATHS 一樣（test_deploy.sh 會比對兩邊一致）
EXPECTED=(lib public/assets node_modules storage/webpack-stats.json storage/webpack-admin-stats.json)

[ $# -eq 2 ] || { echo "用法：bash $0 <正式目錄> <備份 .tgz>"; exit 2; }
ROOT="$(cd "$1" && pwd)"; BK="$2"; META="$2.meta"
[ -f "$BK" ] || { echo "!! 找不到備份 $BK"; exit 1; }
[ -f "$META" ] || { echo "!! 找不到清單 $META"; exit 1; }
BEFORE="$(head -n 1 "$META")"
mapfile -t PATHS < <(tail -n +2 "$META")

# 清單要剛好是固定的五項（比排序後的完整列表：缺、重複、多、空行都會不同）
if ! diff <(printf '%s\n' "${PATHS[@]}" | sort) <(printf '%s\n' "${EXPECTED[@]}" | sort) >/dev/null; then
  echo "!! 備份清單 $META 不是固定的五項（${EXPECTED[*]}），停止（正式目錄、git 都沒動）："
  diff <(printf '%s\n' "${PATHS[@]}" | sort) <(printf '%s\n' "${EXPECTED[@]}" | sort) | sed 's/^/   /' || true
  exit 1
fi
git -C "$ROOT" cat-file -e "$BEFORE^{commit}" 2>/dev/null || { echo "!! 舊版 commit $BEFORE 不存在，停止（正式目錄、git 都沒動）"; exit 1; }

# 動手前：HEAD 查得到、索引和工作樹都乾淨，才往下（大沈 12/22 第四輪 1）
CUR="$(git -C "$ROOT" rev-parse --verify -q HEAD 2>/dev/null)" || CUR=""
[ -n "$CUR" ] || { echo "!! 無法確認 Git 狀態（讀不到 HEAD），停止（正式目錄、git 都沒動），請人工核對"; exit 1; }
git -C "$ROOT" update-index -q --refresh >/dev/null 2>&1 || true
set +e; git_state "$CUR"; st=$?; set -e
if [ "$st" = 2 ]; then
  echo "!! 無法確認 Git 狀態（git diff 查詢失敗），停止（正式目錄、git 都沒動），請人工核對"; exit 1
elif [ "$st" != 0 ]; then
  echo "!! 正式目錄有未提交的修改（已暫存或未暫存），停止（正式目錄、git 都沒動；修改原封保留）："
  git -C "$ROOT" status --short --untracked-files=no 2>/dev/null | head -10 | sed 's/^/   /'
  echo "   請先確認這些修改要留（commit／stash）還是不要，再重跑退回"
  exit 1
fi

TS="$(date +%Y%m%d-%H%M%S)"
NEW="$ROOT/.restore-$TS"; BAD="$ROOT/.replaced-$TS"
mkdir "$NEW"
echo "== 在空目錄解開備份：$NEW"
tar xzf "$BK" -C "$NEW"

# 核清單：解開出來的檔案（不含目錄）要跟 tar 裡列的一模一樣；五項每一項都要在
if ! diff <(tar tzf "$BK" | grep -v '/$' | sed 's#^\./##' | sort) \
          <(cd "$NEW" && find . ! -type d | sed 's#^\./##' | sort) >/dev/null; then
  echo "!! 解開的檔案跟備份清單不合，停止（正式目錄、git 都沒動；$NEW 留著查）"; exit 1
fi
for p in "${EXPECTED[@]}"; do
  [ -e "$NEW/$p" ] || { echo "!! 備份裡沒有 $p，停止（正式目錄、git 都沒動）"; exit 1; }
done
# 備份裡也不能有五項以外的東西（例如有人往 tgz 裡多塞）
extra="$(cd "$NEW" && find . -mindepth 1 ! -type d | sed 's#^\./##' | while read -r f; do
  ok=0; for p in "${EXPECTED[@]}"; do case "$f" in "$p"|"$p"/*) ok=1 ;; esac; done; [ "$ok" = 1 ] || echo "$f"; done)"
[ -z "$extra" ] || { echo "!! 備份裡有五項以外的檔案，停止（正式目錄、git 都沒動）："; echo "$extra" | head -5 | sed 's/^/   /'; exit 1; }
echo "OK   清單相符（固定五項，$(tar tzf "$BK" | grep -vc '/$') 個檔案）"

# 換：先換檔案、最後才 git reset。任何一步失敗 → 已換的全部換回、git 回到退回前，逐項核對後才說「維持原狀」
# 大沈 12/22 第三輪：當項自己換不回（移出成功、放入和搬回都失敗）也要算失敗並列出兩份位置；
# git reset 失敗不能只憑 CUR 宣告原狀，要回查 HEAD、索引、工作樹。
# CUR 已在上面確認過、而且當時索引和工作樹是乾淨的 → 「退回前」＝ HEAD 是 CUR 且乾淨
mkdir "$BAD"
SWAPPED=()
rollback() { # $1=哪一步失敗 $2=當項已知換不回的說明（可空）
  local p i rc=0
  set +e   # 從 git reset 那步（set -e）進來也一樣：每項自己看結束碼，不要半路被 set -e 中斷
  echo "!! 換到一半失敗（$1），把已經換的換回去："
  if [ -n "${2:-}" ]; then echo "   ⚠ $2"; rc=1; fi
  for ((i = ${#SWAPPED[@]} - 1; i >= 0; i--)); do
    p="${SWAPPED[$i]}"
    if mv "$ROOT/$p" "$NEW/$p" && { [ ! -e "$BAD/$p" ] && [ ! -L "$BAD/$p" ] || mv "$BAD/$p" "$ROOT/$p"; }; then
      echo "   已換回 $p"
    else
      echo "   ⚠ 換不回 $p：備份版在 $ROOT/$p 或 $NEW/$p，新版在 $BAD/$p，請人工處理"; rc=1
    fi
  done
  # git：HEAD 要是退回前的 CUR、索引和工作樹要乾淨（動手前確認過是乾淨的，所以 reset 回 CUR 不會抹掉別人的修改）
  # 查不到（git 指令失敗）就不下結論、也不 reset（大沈 12/22 第四輪 2）
  local st
  git_state "$CUR"; st=$?
  if [ "$st" = 1 ]; then
    echo "   git 不是退回前的樣子（HEAD $(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null)），試著 reset 回 ${CUR:0:12}"
    git -C "$ROOT" reset -q --hard "$CUR" 2>&1 | sed 's/^/   /'
    git_state "$CUR"; st=$?
    if [ "$st" = 0 ]; then
      echo "   已把 git 回到 ${CUR:0:12}"
    elif [ "$st" = 1 ]; then
      echo "   ⚠ git 回不到退回前：HEAD $(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null)，請人工 git -C $ROOT reset --hard $CUR"
      git -C "$ROOT" status --short --untracked-files=no 2>/dev/null | head -10 | sed 's/^/     /'; rc=1
    fi
  fi
  if [ "$st" = 2 ]; then
    echo "   ⚠ 無法確認 Git 狀態（git 查詢失敗），請人工核對：HEAD 應為 ${CUR:0:12}、索引和工作樹應乾淨"
    echo "     備份版在 $NEW，換下來的新版在 $BAD（兩份都留著）"
    rc=1
  fi
  if [ "$rc" = 0 ]; then
    echo "已核對：正式目錄五項換回、git HEAD／索引／工作樹都是退回前（${CUR:0:12}），沒有退回成功。"
  else
    echo "⚠ 有東西沒回到退回前，請看上面每一行的位置人工處理。"
  fi
  exit 1
}
set +e
for p in "${EXPECTED[@]}"; do
  moved_out=0
  if [ -e "$ROOT/$p" ] || [ -L "$ROOT/$p" ]; then
    if ! { mkdir -p "$BAD/$(dirname "$p")" && mv "$ROOT/$p" "$BAD/$p"; }; then
      if [ -e "$ROOT/$p" ] || [ -L "$ROOT/$p" ]; then rollback "移走 $p"
      else rollback "移走 $p" "$p 移走失敗而且不在正式目錄了：請找 $BAD/$p；備份版在 $NEW/$p"; fi
    fi
    moved_out=1
  fi
  if ! { mkdir -p "$ROOT/$(dirname "$p")" && mv "$NEW/$p" "$ROOT/$p"; }; then
    if [ "$moved_out" = 1 ]; then
      if [ -e "$ROOT/$p" ] || [ -L "$ROOT/$p" ]; then
        rollback "放入 $p" "$p 放入失敗，正式目錄的 $p 不知道是哪一版：新版應在 $BAD/$p，備份版應在 $NEW/$p"
      elif mv "$BAD/$p" "$ROOT/$p"; then
        echo "   $p 放入失敗，已把新版搬回 $ROOT/$p"
        rollback "放入 $p"
      else
        rollback "放入 $p" "$p 放入和搬回都失敗，正式目錄現在沒有 $p：新版在 $BAD/$p，備份版在 $NEW/$p"
      fi
    else
      rollback "放入 $p"
    fi
  fi
  SWAPPED+=("$p")
done
set -e

echo "== git 回到舊版 ${BEFORE:0:12}"
if ! git -C "$ROOT" reset --hard "$BEFORE"; then
  rollback "git reset"
fi
rm -rf "$NEW"

echo ""
echo "退回完成：HEAD $(git -C "$ROOT" rev-parse --short HEAD)，${EXPECTED[*]} 已換回備份的內容"
echo "換下來的新版在 $BAD（確認沒問題再刪）"
echo "接著一個一個 reload（不要 pm2 reload events）：pm2 ls 看 id，reload 一個、等它 online 且 3000 回應，再換下一個"

# 這個資料夾是「收進來的第三方套件」

- 套件：`koa-sqlite3-session` 2.0.2（MIT，原作者 CodeColorist；授權全文見同資料夾的 `LICENSE`）
- 來源：正式機 `node_modules/koa-sqlite3-session` 的原樣複製（2026-12-03）。**沒有改過任何一行。**
- 為什麼放進來：這個套件在套件庫已經下載不到（404），原作者的程式庫也不在了，專案因此沒辦法從零重新安裝。
  收進來之後 `package.json` 用 `file:./vendor/koa-sqlite3-session` 指向這裡。
- 沒辦法做到的：跟原作者發佈的版本逐檔比對（上游已經不存在）。它是當時線上實際在跑的那一份。

## 改這裡的檔要注意

`file:` 相依在 yarn v1 是**複製**不是連結：改了這個資料夾裡的檔，要重新 `yarn install`
（或先刪掉 `node_modules/koa-sqlite3-session` 再裝）才會生效。

## 之後想換掉它

它只是 `koa-generic-session` 的 sqlite3 儲存層（一個類別、五句 SQL）。要升級或改用別的儲存層時，
把 `package.json` 的那一行改回套件庫的來源、刪掉這個資料夾即可。

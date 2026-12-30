---
name: verify
description: 活動訊息佈告（本 repo）改動的驗收方法：本機跑測試、測試站逐頁檢查、SEO／JSON-LD 與 XSS 的驗法、手機與桌機截圖、回報清單範本。開發票上的「怎麼驗」指到這裡。觸發詞：驗收、驗證、verify、怎麼驗、測試站檢查、上線前檢查。
---

# 驗收改動（verify）

這份寫給審查這個 repo 改動的人與代理（Claude、codex、agy 等）。
開發票上的「怎麼驗」會指到這裡；票上若另有寫明的項目，以票上為準，這份是共同底線。

## 三條先講清楚

1. **測試站才能動，正式站只能看。** 測試站網址與登入方式見開發票。
   正式站只准用 GET 讀頁面，不可登入後台、不可送表單、不可新增或修改活動，也不可對正式站送 XSS 或任何攻擊字串。
2. **測試帳號見開發票。** 帳號、密碼、主機位址不寫進 repo、不寫進 PR、不寫進 commit 訊息。
3. **每一項都要有證據。** 「看起來正常」不算通過。證據是：網址＋HTTP 狀態碼＋你看到的關鍵內容（或截圖）。

## 一、本機跑測試

### 環境

- Node 版本照 `.nvmrc`（目前是 v22 系列，`package.json` 的 `engines` 也要求 `^22.0.0`）。
  用 nvm 的話：`nvm use`
- 安裝套件一律鎖版本：

```bash
yarn install --frozen-lockfile
```

  `yarn.lock` 有變動就是改動的一部分，要在 PR 裡說明原因。

### 跑全部測試

測試檔是 `tests/` 底下所有 `*-test.js`，用 mocha 跑，`tests/spec.js` 會先載入（設定 `src/...` 這類路徑）。

```bash
NODE_ENV=test node_modules/.bin/mocha --harmony --timeout 500000 \
  --require co-mocha tests/spec.js --compilers js:babel-core/register \
  -R spec $(find tests -name "*-test.js")
```

只跑一支（例如改了 SEO）：把最後一段換成檔名，例如 `tests/seo-test.js`。

> `make test` 等同上面的指令，但它先跑 lint，而且 Makefile 用 `npm bin` 找執行檔；
> 新版 npm 已經拿掉 `npm bin`，跑不動時直接用上面的指令。

### 已知跟環境有關的失敗

下面這幾個在某些本機環境會失敗，**不是你的改動造成的**。回報時照實列出，並註明「已知環境因素」：

| 測試檔 | 現象 | 原因 |
|--------|------|------|
| `tests/upload-path-test.js` | 「一般檔名照常對到上傳目錄裡」「不做 URL 解碼」兩項在 Windows 失敗（回 null） | 測試寫死 POSIX 路徑，Windows 的路徑分隔符不同；在 Linux／macOS 會過 |
| `tests/notice-b2-test.js` | sitemap HTTP 測試拿到 503，預期 200 | 本機讀不到 sitemap 需要的資料時，程式刻意回 503（不回空的 sitemap）；在有資料的環境會過 |

判斷原則：

- 改動前後各跑一次全部測試。**改動前就失敗、改動後仍是同一批**，才算環境因素。
- 改動後多出任何一個失敗，就是這次改動的問題，不可歸給環境。
- 你改到的功能要有對應的測試；新增的測試要附在同一個 PR。

### Windows 注意事項／環境前提

在 Windows 或權限受限的沙箱跑，先確認兩個前提，缺一個就會出現 `EPERM`：

- **可寫的快取目錄**：Babel 預設把快取寫到家目錄（`.babel.json`），家目錄不可寫就失敗。
  用環境變數指到可寫的位置，或乾脆關掉快取（較慢但不寫檔）。
- **可以開子行程**：sqlite3 安裝腳本、`node_modules/.bin/mocha`（它會再開一個 `_mocha`）、PM2 的 fork 模式都要開子行程。
  不准開子行程的沙箱，改用下面直接以 `node` 執行的寫法；要把服務跑起來看，也直接用 `node` 起，不經 PM2。

**安裝**：`yarn install --frozen-lockfile` 在 sqlite3 那步出現 `spawn EPERM` 時，先略過安裝腳本，再手動抓 sqlite3 的預編譯檔：

```powershell
yarn install --frozen-lockfile --ignore-scripts
cd node_modules/sqlite3
npx prebuild-install -r napi
cd ../..
```

  抓完確認 `node_modules/sqlite3/build/Release/node_sqlite3.node` 存在。

**跑全部測試**（PowerShell；不用 bash 的 `find`，改由 PowerShell 列出 `*-test.js`，並直接用 `node` 執行 `_mocha`，不經會開子行程的 `.bin/mocha`）：

```powershell
$env:NODE_ENV = 'test'
$env:BABEL_CACHE_PATH = Join-Path $env:TEMP 'babel-cache.json'   # 或改設 $env:BABEL_DISABLE_CACHE = '1'
$files = Get-ChildItem tests -Recurse -Filter *-test.js | ForEach-Object { $_.FullName }
node --harmony node_modules/mocha/bin/_mocha --timeout 500000 --require co-mocha tests/spec.js `
  --compilers js:babel-core/register -R spec $files
```

  只跑一支時，把 `$files` 換成檔名，例如 `tests/seo-test.js`。

**參考基準**（Windows、Node 22.24.0、Yarn 1.22.22 實測）：全部測試 265 通過／5 失敗，加不加這次改動都一樣。
5 個失敗裡包含上表的 `upload-path-test.js` 兩項（回 null）與 `notice-b2-test.js` 的 sitemap 503，都是改動前就有，不算退步。
數字只當參考，判斷仍照上面的原則：以你自己改動前那次的結果為準，改動後多出任何一個失敗就是改動的問題。

## 二、測試站逐頁檢查

部署到測試站後，以下每一頁都要開，桌機與手機寬度都看（見第五節）。
用瀏覽器看畫面，也用 `curl -sI` 或開發者工具看狀態碼。

| 頁面 | 網址 | 預期 |
|------|------|------|
| 首頁 | `/` | 200；活動清單有出來；沒有空白區塊或錯誤訊息；開發者工具 Console 沒有紅字錯誤 |
| 活動列表 | `/w/today` | 200；列表有資料；捲動能載入下一批。捲動對象是內層 `.ui.scrollable` 容器，不是 `window`（捲 `window` 不會載入），載入時會打 `/api/v1/posts?offset=20&limit=20`、`offset=40`… |
| 搜尋 | `/search` | 200；不帶查詢只出少量幾筆（實測 2 筆），沒有換頁或捲動載入，這是正常的；搜尋框要點右上放大鏡圖示才出現 |
| 行事曆 | `/w/cal` | 200；月曆有出來，當天有活動的日期點下去看得到活動 |
| 單一活動 | `/w/<活動代碼>` | 200；標題、日期、地點、主辦單位、內文都正確；`<title>` 是「`<活動名稱>`｜活動訊息佈告」，`og:title` 是活動名稱本身，兩者都不是 `undefined` |
| 不存在的活動 | `/w/ZZZZZZZZ` | **404**（不可是 200 的空頁）；頁面原始碼有 `<meta name="robots" content="noindex" />`。Console 會有 1 則主文件 404 的網路紅字，這是預期的，不算錯誤；JS 例外仍要是 0 |
| 後台 | `/ring` | **只在測試站測**。用開發票上的測試帳號登入，能看到列表、能開編輯畫面；改過的功能實際操作一次 |
| Sitemap | `/sitemap.xml` | 200；`Content-Type` 是 XML；內容是 sitemap 索引，列出的子檔（例如 `sitemap-events-1.xml`）逐一打開也是 200 |
| robots | `/robots.txt` | 200；純文字；有 `Disallow: /ring`，有 `Sitemap:` 指向主站 sitemap |

活動代碼從首頁或列表隨便點一則取得；改到特定活動類型（例如線上活動、沒有地點的活動）時，要各挑一則測。

正式站可以用同樣的網址做**唯讀**比對（只 GET），例如確認上線後 `/sitemap.xml` 與 `/w/ZZZZZZZZ` 的狀態碼。

## 三、SEO／JSON-LD 改動

1. 在測試站開單一活動頁，檢視原始碼（不是開發者工具的 DOM），找 `<script type="application/ld+json">`，
   確認 JSON 合法、`@type` 是 `Event`，`name`、`startDate`、`location`、`organizer` 有值且正確。
2. 用 Google Rich Results Test（ https://search.google.com/test/rich-results ）：
   - 測試站不能被 Google 讀取時，選「程式碼」分頁，把頁面原始碼整份貼進去測。
   - 上線後再用正式站網址測一次（這是 GET，可以）。
   - 預期：偵測到「活動」項目，**沒有錯誤**；警告逐條列在回報裡，說明是否可接受。
   - **無頭或未登入 Google 的代理跑不了這個工具**：會跳「請登入帳戶」並出現 reCAPTCHA，不可繞過。
     代理改為逐項核對第 1 點的 SSR JSON-LD：必填 `name`、`startDate`、`location`，
     建議欄位 `endDate`、`eventStatus`、`eventAttendanceMode`、`image`、`description`、`organizer`、`offers`、`performer`，
     列出缺哪幾個；回報寫「Rich Results Test：受阻，待已登入的人補跑」。
3. 檢查 `<link rel="canonical">` 指向主站網址，`og:image`、`og:description` 有值。
4. 至少測三種活動：一般實體活動、線上活動、資料不完整的活動（例如沒有結束時間）。
   - 線上活動要有網址才會輸出 `VirtualLocation`；正式站現成的很少（標題寫「線上」但有填主辦單位地址的，輸出的是實體 `Place`）。
     找不到現成的，就在測試站建一則「沒有地址、有網址」的活動來測。
   - 地點與連結都沒有的活動，程式**刻意不輸出** `Event` JSON-LD（只剩 `BreadcrumbList` 等），這是預期行為，不算漏出。

## 四、XSS 修補

**只在測試站做。** 用測試帳號在後台新增或編輯一則活動，把下面三個字串分別放進改到的欄位（標題、內文、地點、主辦單位等）：

```
<b>XSSCHK</b>
"><img src=x onerror=alert(1)>
</script><b>x
```

存檔後到前台開那則活動，逐一確認：

1. **畫面**：字串原樣顯示成文字，`XSSCHK` 沒有變粗體，沒有出現破圖。
2. **頁面原始碼**（檢視原始碼，伺服器輸出的 HTML）：看到的是跳脫後的 `&lt;b&gt;XSSCHK&lt;/b&gt;`，
   或在 JSON 裡是 `\u003c` 這類寫法；**不可**出現未跳脫的 `<img src=x onerror=` 或提早結束的 `</script>`。
3. **DOM**：開發者工具 Console 執行
   `document.querySelectorAll('img[src="x"]').length` 應為 `0`；
   `document.querySelectorAll('b').length` 不應因為這則活動而增加。
4. **alert 次數為 0**：開頁前在 Console 先執行
   `window.__alerts=0; window.alert=function(){window.__alerts++}`，再操作頁面（含換頁、回上一頁），
   最後看 `window.__alerts` 是 `0`。用自動化工具（Playwright 等）時，監聽 dialog 事件計數，結果要是 0。
5. 列表頁、行事曆、搜尋結果等**會顯示同一欄位的其他頁面**也要各看一次。
6. 驗完把測試活動刪除或下架，回報裡寫明。

## 五、桌機與手機寬度、截圖

- 每個改到的頁面截兩張：**桌機寬 1280px**、**手機寬 390px**（開發者工具裝置模式，或自動化工具設定 viewport）。
- 截的是**視窗截圖**（viewport，1280×800、390×844），並附版面量測數字：
  `innerWidth`、`document.documentElement.scrollWidth`、`scrollHeight`、破圖數。
- 看三件事：版面沒有破掉、沒有出現橫向捲軸、按鈕與連結點得到。
- 橫向捲軸用 `document.documentElement.scrollWidth <= innerWidth` 判斷。
  **不要**掃元素的 `getBoundingClientRect().right`：本站有藏在畫面外的側選單（`bm-menu-wrap`、`bm-overlay`），掃元素會誤報溢出。
- 改到畫面的，附改動前與改動後各一組。

### 截圖放哪裡

截圖**附在開發票上**（上傳成附件或貼在票的留言裡）。
不要提交進 repo，也不要在 PR 或回報裡寫本機或伺服器的檔案路徑。PR 裡寫「截圖見開發票」即可。

## 六、回報範本

驗收結果照這個格式貼在開發票留言（PR 裡可貼同一份，但不放帳號與內部網址）。
每項只能填「通過」「失敗」「不適用」「受阻」（工具跑不了，寫原因與改用的驗法），並附證據。
正式站唯讀比對時用同一份範本，把逐頁那段標成正式站，後台與 XSS 填不適用。

```
驗收結果：<PR 編號或分支名>，<驗收日期>，<驗收者>
環境：Node <版本>；測試站（網址見開發票）／正式站唯讀 GET

【本機測試】
- 全部測試：<N> 通過／<N> 失敗
- 失敗清單：<測試名稱>　原因：<已知環境因素／本次改動>
- 改動前同一批失敗：是／否

【逐頁】（測試站／正式站唯讀，擇一）
| 項目 | 網址 | 狀態碼 | 結果 | 證據 |
|------|------|--------|------|------|
| 首頁 | / | 200 | 通過 | 截圖 1、2 |
| 列表 | /w/today | 200 | 通過 | |
| 搜尋 | /search | 200 | 通過 | |
| 行事曆 | /w/cal | 200 | 通過 | |
| 單一活動 | /w/<代碼> | 200 | 通過 | title＝<活動名> |
| 不存在活動 | /w/ZZZZZZZZ | 404 | 通過 | 有 noindex |
| 後台 | /ring | 200 | 通過 | 操作了 <哪個功能> |
| sitemap | /sitemap.xml | 200 | 通過 | 子檔 <N> 個都 200 |
| robots | /robots.txt | 200 | 通過 | |

【SEO／JSON-LD】（沒改到填不適用）
- Rich Results Test：錯誤 <N>，警告 <N>（逐條：…）／受阻，待已登入的人補跑
- 實體活動 /w/<代碼>：JSON 合法，必填缺 <…>，建議欄缺 <…>
- 線上活動 /w/<代碼>：同上（找不到現成的寫明，改用測試站新建的那則）
- 資料不完整 /w/<代碼>：同上

【XSS】（沒改到填不適用）
- 測的欄位：<…>
- 畫面原樣顯示：通過／失敗
- 原始碼已跳脫：通過／失敗（看到的寫法：…）
- img[src="x"] 數量：0
- alert 次數：0
- 測試活動已清除：是／否

【寬度】
- 1280px：通過／失敗（截圖 …；innerWidth <N>、scrollWidth <N>、破圖 <N>）
- 390px：通過／失敗（截圖 …；innerWidth <N>、scrollWidth <N>、破圖 <N>）

【結論】通過（可上線）／通過但附註（可上線，附註項逐條列出並說明合併前修或另開票）／不通過（不可上線），原因：…
```

## 不要做的事

- 不對正式站送任何寫入請求或攻擊字串。
- 不把帳號、密碼、主機位址、內部網址、內部人員信箱寫進 repo、PR、commit 或公開留言。
- 不把「工具說成功」當成通過；回到頁面上看到結果才算。
- 不把改動後才出現的測試失敗歸給環境。

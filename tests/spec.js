// 測試共用設定：讓測試檔也能用 'src/...'、'config/...' 這種路徑 require（跟 src/server/index.js 一樣）
const path = require('path')
const modulePath = require('app-module-path')

modulePath.addPath(path.join(__dirname, '..'))
modulePath.addPath(path.join(__dirname, '../src'))

require('babel-polyfill')

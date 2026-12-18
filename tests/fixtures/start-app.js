// 測試用：像 pm2 一樣用 fork（有 IPC）把整個站帶起來，看它聽好 port 之後會不會送 'ready'（ready-signal-test.js 用）
process.env.NODE_ENV = 'test'
process.env.PORT = '0'
const path = require('path')
const modulePath = require('app-module-path')
modulePath.addPath(path.join(__dirname, '../..'))
modulePath.addPath(path.join(__dirname, '../../src'))
modulePath.addPath(path.join(__dirname, '../../styles'))
require('babel-core/register')
require('babel-polyfill')
require('src/server/koa.js')

// 活動頁顯示與分享改善（小薇 12/22 工單 A1～A5）
// 跑法：make test-spec
import { expect } from 'chai'
import fs from 'fs'
import path from 'path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ogImages, ogDescription, registerUrl, lineShareUrl, fileList, uploadUrl
} from 'src/shared/utils/og-utils'
import LineShareButton from 'src/shared/components/LineShareButton'
import Post from 'src/shared/components/PostDetailComponent'

const BASE = 'https://event.oursweb.net'
const ROOT = path.join(__dirname, '..')

describe('A1 分享卡圖片與描述', () => {
  it('有圖時第一張是海報、不放 logo', () => {
    const file = JSON.stringify(['2026/12/海報 1.jpg', 'a.pdf', 'b.PNG'])
    expect(ogImages(file, BASE)).to.deep.equal([
      `${BASE}/uploads/2026/12/%E6%B5%B7%E5%A0%B1%201.jpg`,
      `${BASE}/uploads/b.PNG`
    ])
  })

  it('沒有圖、沒有檔、壞 JSON 都用 logo', () => {
    const logo = [`${BASE}/images/oursevents@2x.png`]
    expect(ogImages(JSON.stringify(['a.pdf']), BASE)).to.deep.equal(logo)
    expect(ogImages(undefined, BASE)).to.deep.equal(logo)
    expect(ogImages('{壞掉', BASE)).to.deep.equal(logo)
    expect(ogImages('', BASE)).to.deep.equal(logo)
  })

  it('檔名裡的 # ? 會編碼', () => {
    expect(uploadUrl(BASE, 'x/a#b?.jpg')).to.equal(`${BASE}/uploads/x/a%23b%3F.jpg`)
    expect(fileList(['a.jpg', 3, null])).to.deep.equal(['a.jpg'])
  })

  it('描述去 HTML、去【欄位】標籤、80 字截斷', () => {
    const c = '<p>【時間】12/24&nbsp;19:30</p>\n<script>x()</script>【地點】禮拜堂 歡迎&amp;全家'
    expect(ogDescription(c)).to.equal('12/24 19:30 禮拜堂 歡迎&全家')
    const long = '字'.repeat(100)
    expect(ogDescription(long)).to.equal('字'.repeat(80) + '…')
    expect(ogDescription(null)).to.equal('')
  })
})

describe('A2 報名按鈕與海報位置', () => {
  it('【報名】後面的網址抓得到，結尾標點不算', () => {
    expect(registerUrl('【報名】https://forms.gle/abc123。')).to.equal('https://forms.gle/abc123')
    expect(registerUrl('【 報 名 】請按：https://a.tw/x?y=1）')).to.equal('https://a.tw/x?y=1')
    expect(registerUrl('【報名】電話 02-1234')).to.equal(null)
    expect(registerUrl('報名 https://a.tw')).to.equal(null)
    expect(registerUrl('【報名】javascript:alert(1)')).to.equal(null)
  })

  it('內文【報名】那一行畫成按鈕、其他行照舊', () => {
    const p = new Post({})
    const html = renderToStaticMarkup(
      <div>{p.parseContent('第一行\n【報名】https://forms.gle/abc')}</div>)
    expect(html).to.contain('class="ui orange button"')
    expect(html).to.contain('href="https://forms.gle/abc"')
    expect(html).to.contain('rel="noopener noreferrer"')
    expect(html).to.contain('第一行')
  })

  it('海報輪播在標題正下方（原始碼順序）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/shared/components/PostDetailComponent.js'), 'utf8')
    const h1 = src.indexOf('<h1 className="title">')
    const imgs = src.indexOf('{ this.renderImageAttachments() }')
    const desc = src.indexOf('<div className="description">')
    expect(h1).to.be.above(-1)
    expect(imgs).to.be.above(h1)
    expect(imgs).to.be.below(desc)
  })

  it('說明文字靠左、不左右對齊', () => {
    const css = fs.readFileSync(path.join(ROOT, 'styles/css/screen.css'), 'utf8')
    expect(css).to.not.match(/text-align:\s*justify/)
  })
})

describe('A3 LINE 分享鈕', () => {
  it('伺服器畫得出來、網址編碼、新分頁', () => {
    const html = renderToStaticMarkup(<LineShareButton url={`${BASE}/w/abc?x=1&y=2`} />)
    expect(html).to.contain('href="https://social-plugins.line.me/lineit/share?url=' +
      'https%3A%2F%2Fevent.oursweb.net%2Fw%2Fabc%3Fx%3D1%26y%3D2"')
    expect(html).to.contain('target="_blank"')
    expect(html).to.contain('<svg')
    expect(lineShareUrl('a b')).to.equal('https://social-plugins.line.me/lineit/share?url=a%20b')
  })

  it('沒有網址就不畫', () => {
    expect(renderToStaticMarkup(<LineShareButton />)).to.not.contain('<a')
  })

  it('兩個頁面都不再用 react-line-social', () => {
    for (const f of ['PostDetailComponent.js', 'OgComponent.js']) {
      const src = fs.readFileSync(path.join(ROOT, 'src/shared/components', f), 'utf8')
      expect(src, f).to.not.contain('react-line-social')
      expect(src, f).to.contain('<LineShareButton')
    }
  })
})

describe('A4 手機可以放大', () => {
  it('viewport 不鎖縮放', () => {
    const html = fs.readFileSync(path.join(ROOT, 'views/index.html'), 'utf8')
    const m = html.match(/<meta name="viewport" content="([^"]*)"/)
    expect(m).to.not.equal(null)
    expect(m[1]).to.equal('width=device-width, initial-scale=1.0')
  })
})

describe('A5 列表日期與兩行標題', () => {
  it('首頁每則有日期標籤', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/shared/components/HomeComponent.js'), 'utf8')
    expect(src).to.contain('<div className="ui teal horizontal label">{eventDate}</div>')
  })

  it('標題兩行再省略：只加在 title-clamp，全站 .ui.list>.item 不動（小布 12/22 反例）', () => {
    const css = fs.readFileSync(path.join(ROOT, 'styles/css/screen.css'), 'utf8')
    const clamps = css.match(/-webkit-line-clamp:\s*2;/g) || []
    expect(clamps.length).to.be.at.least(2)
    const at = css.indexOf('.ui.list>.item {')
    const item = css.slice(at, css.indexOf('}', at))
    expect(item).to.not.contain('line-clamp')
    expect(item).to.not.contain('-webkit-box')
    const clamp = css.slice(css.indexOf('.ui.list>.item.title-clamp {'), css.indexOf('.ui.list>.item.title-clamp {') + 200)
    expect(clamp).to.contain('-webkit-line-clamp: 2;')
  })

  it('title-clamp 只在「更多活動」與教會頁活動清單；附近活動外層沒有', () => {
    const read = (f) => fs.readFileSync(path.join(ROOT, 'src/shared/components', f), 'utf8')
    expect(read('PostDetailComponent.js')).to.contain('<div className="item title-clamp" key={item.id}>')
    expect(read('OgComponent.js')).to.contain('className="item title-clamp"')
    expect(read('NearbyList.js')).to.not.contain('title-clamp')
    expect(read('PostComponent.js')).to.not.contain('title-clamp')
  })
})

describe('上線前：app.css／app.js 網址帶版本（小布 12/22）', () => {
  const nunjucks = require('nunjucks')
  const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(ROOT, 'views')), { autoescape: true })
  const ctx = {
    env: { NODE_ENV: 'production' },
    assets: { hash: 'abc123', style: ['/assets/app.css'], script: ['/assets/app.js'] },
  }
  for (const name of ['index.html', 'admin.html']) {
    it(name + ' 的 css／js 連結帶 ?v=建置雜湊', () => {
      const html = env.render(name, ctx)
      expect(html).to.contain('href="/assets/app.css?v=abc123"')
      expect(html).to.contain('src="/assets/app.js?v=abc123"')
    })
  }
  it('換建置雜湊網址就跟著換', () => {
    const a = env.render('index.html', ctx)
    const b = env.render('index.html', Object.assign({}, ctx, { assets: Object.assign({}, ctx.assets, { hash: 'def456' }) }))
    expect(a).to.not.equal(b)
    expect(b).to.contain('app.css?v=def456')
  })
})

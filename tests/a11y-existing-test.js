// 活動網無障礙既有問題（Asana 1221811362088162）
// 12/27 Lighthouse／axe 量正式站首頁與活動頁抓到的項目，逐項鎖住：
// - 分享鈕（react-share 的 role=button div）要有讀屏念得到的名稱
// - 地圖路線的四個圖示按鈕要有名稱
// - ccnda.org 圖片連結、首頁「發佈活動」圖片連結要有名稱
// - 活動圖片要有 alt；只有一張圖時不能讓 <ul> 底下直接放 <a>
// - 標題層級不跳級（首頁 h1→h2；活動頁 h2 之後的「附件」用 h3）
// - 新的顏色對白底（或淺底）至少 4.5:1
// 跑法：make test-spec BIN=node_modules/.bin
import { expect } from 'chai'
import React from 'react'
import ReactDOMServer from 'react-dom/server'
import fs from 'fs'
import path from 'path'
import counterpart from 'counterpart'

counterpart.registerTranslations('zh-hant-tw', require('src/shared/i18n/zh-hant-tw'))
counterpart.setLocale('zh-hant-tw')

const ROOT = path.resolve(__dirname, '..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')

function luminance (hex) {
  const h = hex.replace('#', '')
  const c = [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
function contrast (a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

function blend (hex, over, alpha) {
  const p = (h) => [0, 2, 4].map((i) => parseInt(h.replace('#', '').substr(i, 2), 16))
  const [c, o] = [p(hex), p(over)]
  return '#' + c.map((v, i) => Math.round(v * alpha + o[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('')
}

const KEYS = ['share_facebook', 'share_google', 'share_linkedin', 'share_twitter',
  'ccnda_link', 'event_image', 'route_transit', 'route_walking', 'route_driving', 'route_reset']

describe('無障礙既有問題（1221811362088162）', function () {
  describe('文字（三種語系都要有）', function () {
    ['zh-hant-tw', 'zh-hant-cn', 'en'].forEach(function (loc) {
      it(loc + ' 有 a11y 的十個字串', function () {
        const t = require('src/shared/i18n/' + loc)
        expect(t.a11y, loc).to.be.an('object')
        KEYS.forEach((k) => expect(t.a11y[k], loc + '.' + k).to.be.a('string').and.not.equal(''))
      })
    })
  })

  describe('活動頁', function () {
    const PostDetail = require('src/shared/components/PostDetailComponent')
    const Cls = PostDetail.default || PostDetail

    function attachHtml (files, context) {
      const inst = new Cls({ post: { detail: { file: JSON.stringify(files) } } })
      inst.props = { post: { detail: { file: JSON.stringify(files) } } }
      inst.context = context || {}
      return ReactDOMServer.renderToStaticMarkup(inst.renderImageAttachments())
    }

    it('一張圖：img 有 alt、連結有 href（鍵盤能開）、不放進 slider-list', function () {
      const html = attachHtml(['a/one.jpg'])
      expect(html).to.match(/<img [^>]*alt="活動圖片 1/)
      expect(html).to.match(/<a [^>]*href="\/uploads\/a\/one\.jpg"/)
      expect(html).to.not.contain('slider-list')
    })

    it('伺服器端：全域語系是 en、這個請求是繁中 → alt 用請求的繁中', function () {
      const tr = new counterpart.Instance()
      tr.registerTranslations('zh-hant-tw', require('src/shared/i18n/zh-hant-tw'))
      tr.setLocale('zh-hant-tw')
      counterpart.registerTranslations('en', require('src/shared/i18n/en'))
      counterpart.setLocale('en')
      try {
        const html = attachHtml(['a/one.jpg'], { translator: tr })
        expect(html).to.match(/alt="活動圖片 1/)
      } finally {
        counterpart.setLocale('zh-hant-tw')
      }
    })

    it('兩張圖：每張都有各自的 alt，且由 nuka-carousel 包成 <li>', function () {
      const html = attachHtml(['a/one.jpg', 'a/two.png'])
      expect(html).to.match(/alt="活動圖片 1/)
      expect(html).to.match(/alt="活動圖片 2/)
      expect(html).to.match(/<li class="slider-slide"[^>]*><a /)
    })

    it('分享鈕裡有讀屏念得到的文字（sr-only），「附件」標題是 h3', function () {
      const src = read('src/shared/components/PostDetailComponent.js')
      ;['share_facebook', 'share_linkedin', 'share_twitter'].forEach(function (k) {
        expect(src).to.contain("<span className=\"sr-only\">{a11yText(this.context, 'a11y." + k + "')}</span>")
      })
      expect(src).to.not.match(/<h4 className="ui horizontal divider header/)
      expect(src).to.match(/<h3 className="ui horizontal divider header attachments-title">/)
      expect(src).to.match(/aria-label=\{a11yText\(this\.context, 'a11y\.ccnda_link'\)\}/)
    })

    it('react-share 的按鈕真的會把 sr-only 子元素畫出來', function () {
      const { ShareButtons } = require('react-share')
      const html = ReactDOMServer.renderToStaticMarkup(
        <ShareButtons.FacebookShareButton url="https://event.oursweb.net/w/x">
          <span className="sr-only">{counterpart('a11y.share_facebook')}</span>
        </ShareButtons.FacebookShareButton>
      )
      expect(html).to.match(/role="button"[^>]*>.*<span class="sr-only">分享到 Facebook<\/span>/)
    })
  })

  describe('地圖路線按鈕', function () {
    it('四個圖示按鈕都有 aria-label、type=button，圖示 aria-hidden', function () {
      const src = read('src/shared/components/addon/maps/gmap.js')
      ;['transit', 'walking', 'driving', 'reset'].forEach(function (k) {
        expect(src).to.contain("aria-label={a11yText(this.context, 'a11y.route_" + k + "')}")
      })
      expect(src.match(/type="button"/g) || []).to.have.length.of.at.least(4)
      expect(src).to.not.match(/<i className="(bus|child|car|ban) icon"><\/i>/)
    })
  })

  describe('首頁', function () {
    it('列表標題用 h2（h1 之後不跳到 h3），圖片連結有名稱', function () {
      const src = read('src/shared/components/HomeComponent.js')
      expect(src).to.not.match(/<h3>\s*<Link to=\{`\/w\//)
      expect(src).to.match(/<h2 className="news-item-title">/)
      expect(src).to.match(/<Link to="\/post" aria-label=\{a11yText\(this\.context, 'header\.post'\)\}>/)
      expect(src).to.match(/<Link to="\/w\/today" aria-label=\{a11yText\(this\.context, 'header\.overview'\)\}>/)
      expect(src).to.match(/aria-label=\{a11yText\(this\.context, 'a11y\.ccnda_link'\)\}/)
    })

    it('月曆頁「附近」圖示按鈕有名稱', function () {
      const src = read('src/shared/components/wall/WallButtons.js')
      expect(src).to.match(/to="\/nearby" aria-label=\{a11yText\(this\.context, 'header\.nearby'\)\}/)
    })
  })

  describe('無障礙文字走 context.translator（伺服器端語系跟畫面一致）', function () {
    ;['src/shared/components/PostDetailComponent.js', 'src/shared/components/OgComponent.js',
      'src/shared/components/HomeComponent.js', 'src/shared/components/addon/maps/gmap.js',
      'src/shared/components/wall/WallButtons.js'].forEach(function (f) {
      it(f, function () {
        const src = read(f)
        expect(src).to.contain('a11yText(this.context, ')
        expect(src).to.match(/^import \{ a11yText \} from 'shared\/utils\/a11y-text'$/m)
        expect(src).to.match(/static contextTypes = \{[^}]*translator: PropTypes\.object/)
        expect(src).to.not.match(/counterpart\('a11y\./)
      })
    })

    it('a11yText：有 translator 用它，沒有才用全域 counterpart', function () {
      const { a11yText } = require('src/shared/utils/a11y-text')
      const Translator = counterpart.Instance
      const tr = new Translator()
      tr.registerTranslations('en', require('src/shared/i18n/en'))
      tr.setLocale('en')
      expect(a11yText({ translator: tr }, 'a11y.share_facebook')).to.equal('Share on Facebook')
      expect(a11yText({}, 'a11y.share_facebook')).to.equal('分享到 Facebook')
      expect(a11yText(undefined, 'a11y.event_image', { n: 2 })).to.equal('活動圖片 2（點開放大）')
    })
  })

  describe('顏色對比 ≥ 4.5:1', function () {
    const css = read('styles/css/screen.css')
    const block = css.slice(css.indexOf('Asana 1221811362088162'))

    it('screen.css 有無障礙對比區塊', function () {
      expect(css).to.contain('Asana 1221811362088162')
    })

    ;[
      ['連結 a', /\na \{ color: (#[0-9a-f]{6}); \}/, '#ffffff'],
      // 首頁列表外框 opacity .9：白字對「跟白底混色後」的色塊
      ['橘色標籤／按鈕（含 opacity .9）', /\.ui\.orange\.label[\s\S]*?background-color: (#[0-9a-f]{6})/, '#ffffff', 0.9],
      ['藍綠標籤／按鈕（含 opacity .9）', /\.ui\.teal\.label[\s\S]*?background-color: (#[0-9a-f]{6})/, '#ffffff', 0.9],
      ['紅色按鈕', /\.ui\.red\.button[^{]*\{ background-color: (#[0-9a-f]{6})/, '#ffffff'],
      ['重點摘要文字（底 #f8f9fa）', /\.event-facts dd \{ color: (#[0-9a-f]{6}); \}/, '#f8f9fa']
    ].forEach(function ([name, re, bg, alpha]) {
      it(name, function () {
        const m = block.match(re)
        expect(m, name + ' 找不到顏色').to.not.equal(null)
        const fg = alpha ? blend(m[1], '#ffffff', alpha) : m[1]
        expect(contrast(fg, bg), name + ' ' + m[1]).to.be.at.least(4.5)
      })
    })

    it('附件鈕不再被 Semantic 的 .ui.label > a opacity .5 沖淡', function () {
      expect(block).to.match(/ul\.fileList > li > div > a \{ opacity: 1 !important; \}/)
    })

    it('頁尾版本字（#595959 對白底）放進 <footer>', function () {
      const html = read('views/index.html')
      const m = html.match(/<footer class="site-version"[^>]*color:(#[0-9a-f]{6})/)
      expect(m).to.not.equal(null)
      expect(contrast(m[1], '#ffffff')).to.be.at.least(4.5)
    })
  })
})

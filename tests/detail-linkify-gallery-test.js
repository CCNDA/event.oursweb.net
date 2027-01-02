// 單一活動頁 /w/<code>：內文自動連結、附件名稱（2026-12-26 UX 稽核）
// 跑法：make test-spec（NODE_ENV=test）
import { expect } from 'chai'
import React from 'react'
import ReactDOMServer from 'react-dom/server'
import { linkifySegments, renderLinkified, trimUrlText } from 'src/shared/utils/linkify-utils'
import { isAutoFileName, attachmentLabel } from 'src/shared/utils/file-utils'
import zhTW from 'src/shared/i18n/zh-hant-tw'
import en from 'src/shared/i18n/en'

function links (text) {
  return linkifySegments(text).filter(s => s.type === 'link')
}

function html (text) {
  return ReactDOMServer.renderToStaticMarkup(
    React.createElement('p', null, renderLinkified(text))
  )
}

describe('活動內文自動連結', function () {
  it('網址後面接全形括號中文：連結停在網址，（招生資訊）留在連結外', function () {
    const segs = linkifySegments('報名 https://example.org/apply（招生資訊）請洽')
    expect(segs).to.deep.equal([
      { type: 'text', text: '報名 ' },
      { type: 'link', text: 'https://example.org/apply', href: 'https://example.org/apply' },
      { type: 'text', text: '（招生資訊）請洽' },
    ])
  })

  it('各種全形標點都會截斷：，。、；：！？「」', function () {
    const marks = ['，', '。', '、', '；', '：', '！', '？', '「', '」', '）']
    marks.forEach(function (ch) {
      const l = links('網址 https://a.org/x' + ch + '後面')
      expect(l, ch).to.have.length(1)
      expect(l[0].href, ch).to.equal('https://a.org/x')
    })
  })

  it('網址後直接接中文字（沒有標點）也截斷', function () {
    expect(links('https://a.org/p請報名')[0].href).to.equal('https://a.org/p')
  })

  it('網址內成對的括號保留：Wikipedia_(x)', function () {
    expect(links('見 https://en.wikipedia.org/wiki/Foo_(x) 說明')[0].href)
      .to.equal('https://en.wikipedia.org/wiki/Foo_(x)')
    expect(links('見 https://en.wikipedia.org/wiki/Foo_(x).')[0].href)
      .to.equal('https://en.wikipedia.org/wiki/Foo_(x)')
  })

  it('結尾的句點、逗號、分號、冒號與不成對的 ) 不算網址', function () {
    expect(links('請看 https://a.org/x.')[0].href).to.equal('https://a.org/x')
    expect(links('請看 https://a.org/x, 謝謝')[0].href).to.equal('https://a.org/x')
    expect(links('請看 https://a.org/x; 謝謝')[0].href).to.equal('https://a.org/x')
    expect(links('請看 https://a.org/x: 謝謝')[0].href).to.equal('https://a.org/x')
    expect(trimUrlText('https://a.org/x)')).to.equal('https://a.org/x')
    expect(trimUrlText('https://a.org/x?q=1&r=2')).to.equal('https://a.org/x?q=1&r=2')
  })

  it('一行兩個網址用全形逗號分開：兩個都對', function () {
    expect(links('https://a.org，https://b.org/c。').map(l => l.href))
      .to.deep.equal(['https://a.org', 'https://b.org/c'])
  })

  it('全形括號裡又有網址：截斷後剩下的文字繼續找', function () {
    expect(links('https://a.org/x（備用 https://b.org/y）').map(l => l.href))
      .to.deep.equal(['https://a.org/x', 'https://b.org/y'])
  })

  it('原本會連結的 email 與無 scheme 網域照舊', function () {
    expect(links('信箱 a@b.org。')[0].href).to.equal('mailto:a@b.org')
    expect(links('網站 ccnda.org，歡迎')[0].href).to.equal('http://ccnda.org')
  })

  it('沒有網址的文字原樣回傳', function () {
    expect(linkifySegments('純文字（沒有網址）')).to.deep.equal([{ type: 'text', text: '純文字（沒有網址）' }])
    expect(linkifySegments('')).to.deep.equal([])
  })

  it('輸出 HTML：連結帶 target=_blank 與 rel=noopener，全形括號在 </a> 之後', function () {
    const out = html('報名 https://example.org/apply（招生資訊）')
    expect(out).to.contain('href="https://example.org/apply"')
    expect(out).to.contain('rel="noopener noreferrer"')
    expect(out).to.contain('target="_blank"')
    expect(out).to.contain('https://example.org/apply</a>（招生資訊）')
  })

  describe('XSS：內文已解碼的惡意字串仍被跳脫', function () {
    const PAYLOADS = [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      'http://x.org/"><script>alert(1)</script>',
      "http://x.org/'onmouseover='alert(1)",
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)//http://a.org',
      'data:text/html,<script>alert(1)</script>',
    ]
    PAYLOADS.forEach(function (p) {
      it(p, function () {
        const out = html('前 ' + p + ' 後')
        expect(out).to.not.match(/<script/i)
        expect(out).to.not.match(/<img/i)
        expect(out).to.not.match(/href="\s*(javascript|data):/i)
        // 標籤內不可有事件屬性（文字裡的 onerror= 已跳脫成字，不算）
        expect(out).to.not.match(/<[^>]*\son\w+=/i)
        // 只會產生 <p> 與 <a>
        const tags = (out.match(/<([a-z]+)/ig) || []).map(t => t.slice(1).toLowerCase())
        tags.forEach(t => expect(['p', 'a']).to.include(t))
      })
    })

    it('網址裡的 " 不會跳出 href 屬性', function () {
      const out = html('http://x.org/a"b')
      expect(out).to.not.contain('a"b"')
      expect(out).to.not.match(/href="[^"]*"[^ >]/)
    })
  })
})

const words = (lang) => (key, opts) => {
  const text = key.split('.').reduce((o, k) => o[k], lang)
  return text.replace(/%\((\w+)\)s/g, (m, k) => opts[k])
}
const tw = words(zhTW)

describe('附件顯示名稱', function () {
  it('英文介面顯示英文', function () {
    expect(attachmentLabel('2017-08-01/12345_67890_11111_o.png', 2, words(en))).to.equal('Attachment 3 (PNG)')
  })

  it('臉書自動檔名（含上傳時間戳）改顯示「附件 N（副檔名）」', function () {
    const f = '2017-08-01/123456789_1234567890123456_1234567890123456789_n_1501234567890.jpg'
    expect(isAutoFileName(f)).to.equal(true)
    expect(attachmentLabel(f, 0, tw)).to.equal('附件 1（JPG）')
    expect(attachmentLabel('2017-08-01/12345_67890_11111_o.png', 2, tw)).to.equal('附件 3（PNG）')
  })

  it('超過 40 字沒有空白的長串也改', function () {
    const f = '2020-01-01/' + 'a'.repeat(41) + '_1501234567890.pdf'
    expect(attachmentLabel(f, 1, tw)).to.equal('附件 2（PDF）')
  })

  it('一般檔名維持原樣（含有空白的長檔名也不動）', function () {
    expect(attachmentLabel('2017-08-01/簡章_1501234567890.pdf', 0, tw)).to.equal('簡章_1501234567890.pdf')
    expect(attachmentLabel('2017-08-01/poster.jpg', 0, tw)).to.equal('poster.jpg')
    const spaced = '2017-08-01/2027 Summer Camp Registration Form for Youth Group.docx'
    expect(attachmentLabel(spaced, 0, tw)).to.equal('2027 Summer Camp Registration Form for Youth Group.docx')
    expect(isAutoFileName('2017-08-01/2027_08_01.jpg')).to.equal(false)
  })
})

describe('單則頁附件區（直接跑 render，抓得到 this 沒綁好）', function () {
  it('有附件的佈告畫得出來，長檔名顯示「附件 N」、href 不變', function () {
    const mod = require('src/shared/components/PostDetailComponent')
    const Cls = mod.default || mod
    const tr = { translate: tw }
    const long = 'f/' + new Array(45).join('a') + '.pdf'
    const props = { shareInfo: { url: 'x' }, auth: { user: {} }, post: { detail: { id: 1, title: 't', content: 'c', file: JSON.stringify(['f/簡章.pdf', long]) } } }
    const inst = new Cls(props)
    inst.props = props
    inst.context = { translator: tr }
    inst.state = inst.state || {}
    inst.renderMoreList = () => null
    const found = []
    const walk = (el) => {
      if (Array.isArray(el)) return el.forEach(walk)
      if (!el || typeof el !== 'object' || !el.props) return
      if (el.props.className === 'fileName') found.push([].concat(el.props.children).join('').trim())
      if (typeof el.props.href === 'string' && el.props.href.indexOf('/uploads/') === 0) found.push(el.props.href)
      walk(el.props.children)
    }
    walk(inst.render())
    expect(found).to.deep.equal(['/uploads/f/簡章.pdf', '簡章.pdf', '/uploads/' + long, '附件 2（PDF）'])
  })
})

describe('報名網址後面直接接全形括號', function () {
  it('報名按鈕與活動資訊的網址都停在括號前', function () {
    const { registerUrl } = require('src/shared/utils/og-utils')
    const facts = require('src/shared/utils/event-facts')
    const line = '【報名】https://example.org/apply（招生資訊）'
    expect(registerUrl(line)).to.equal('https://example.org/apply')
    const text = '報名：https://example.org/apply（招生資訊）'
    const out = JSON.stringify(facts.eventFacts({ title: 't', content: text }))
    expect(out).to.contain('https://example.org/apply"')
  })
})

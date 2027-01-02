// 網址切割（src/shared/utils/url-text.js）：內文連結、報名按鈕、重點摘要共用同一套
// 例子多半是 2027-01-02 正式站活動內文裡真的有的網址。跑法：make test-spec（NODE_ENV=test）
import { expect } from 'chai'
import React from 'react'
import ReactDOMServer from 'react-dom/server'
import moment from 'moment'
import { trimUrlText, firstHttpUrl, safeHttpHref } from 'src/shared/utils/url-text'
import { linkifySegments } from 'src/shared/utils/linkify-utils'
import { registerUrl } from 'src/shared/utils/og-utils'
import { eventFacts } from 'src/shared/utils/event-facts'

const inText = (text) => linkifySegments(text).filter((s) => s.type === 'link').map((s) => s.href)
// 同一行文字，三個地方切出來的網址
const three = (after) => ({
  text: inText('報名：' + after)[0],
  button: registerUrl('【報名】' + after),
  facts: eventFacts({ content: '報名：' + after }).registerUrl
})
const all = (u) => ({ text: u, button: u, facts: u })

const KEEP = [ // 整串都是網址
  'https://church611.org/611學房', // 分不出來的保留（小鹿 1/2：上一版把它切斷了）
  'https://example.org/apply聖誕晚會',
  // 「報名」「下載」可能是網頁名稱，也可能是說明文字，光看字分不出來：保留整串。切掉可能指到別頁，保留最多跟 1.6.0 以前一樣（小秘 1/2）
  'https://example.org/611報名',
  'https://example.org/611报名',
  'https://example.org/apply報名',
  'http://www.crown.org.tw/bbb下載訂購單填寫',
  'https://example.org/2027報名',
  'https://example.org/a報名/',
  'https://example.org/05報名表.doc',
  'https://ifstms.org/project/2025澳門多元文化短宣/',
  'https://www.taiwanblessing.tw/2021愛在聖誕愛在宜蘭',
  'http://211.20.140.84/files/2008暑醫療見習營簡章.doc',
  'http://www.dorcas.org.tw/finaldown/download/20061130103520061230生命重建營報名表.doc',
  'https://example.org/中文活動',
  'https://cccanada.org/意大利希臘土耳其',
  'https://www.ttc.edu.sg/chinese/qicheng/饮于溪水边',
  'https://example.org/search?q=聖誕&page=2',
  'https://example.org/a/中文2027活動/報名',
  'https://www.cognitoforms.com/Yftshk/DrAbrahamKuruvilla2027兩天釋經講道研討會',
  'https://topchurch.net/epay/2021聖經解密查經講座/',
  'http://www.deaflive.org.tw/files/105年中秋訂單.docx',
  'http://www.ctts.org.tw/carol/廿一期課程簡介.doc',
  'https://nystm.org/uploads/2023/11/2023年冬季本地短宣體驗報名表_fillable_P1-2_revised.pdf'
]
const CUT = [ // 網址、後面直接接的說明文字
  // 「請報名」只會出現在句子裡，不會是網頁名稱：切掉，按鈕才打得開（小秘 1/2）
  ['https://example.org/apply', '請報名'],
  ['https://example.org/611', '請報名'],
  ['https://example.org/611', '或致電報名'],
  // 前面已經是完整的檔名或編號參數：後面的「下載」「報名」是說明文字
  ['https://example.org/form.php', '報名'],
  ['http://www.hkccca.org/topic.php?id=1', '下載報名表格。'],
  ['http://tinyurl.com/18thlive-lives', '填寫報名表。'],
  ['http://tncfcc.iwomenweb.org.tw/', ')下載報名表，填具後'],
  ['http://www.checkinapps.net/web/', ')免費憑票入座'],
  ['http://www.ccac.ws/cantonese', '地址:'],
  ['http://goo.gl/dKFFJ', '網路報名'],
  ['http://bit.ly/ABSCCCRC', '黑暗不能遮蔽光明'],
  ['https://reurl.cc/V3ADmR', '並至教會辦公室完成繳費報名5/16(日)下午'],
  ['https://m.me/hytyilan', '私訊'],
  ['http://trly.me/u/149', '購票，詳情瀏覽'],
  ['http://www.ctts.org.tw/dean/recruit.htm', '下載相關表格。'],
  ['http://61.221.67.93/donwload/20130322list.doc', '寄至cle@rkf.org.tw'],
  ['https://goo.gl/forms/boEW1CGpPZIqESPR2', '提交報名表，'],
  ['https://example.org/apply', '请报名'],
  ['https://forms.gle/detutSnsp1hgiTdFA', '網上報名'],
  ['http://www.i-link.org.tw', '下載報名表'],
  ['http://www.cef.org.tw', '或www.walei.net'],
  ['http://www.ctts.org.tw/dean/entryform.doc', '下載報名表，填寫完成後'],
  ['https://www.facebook.com/events/321912571206389', '或致電82089868查詢。'],
  ['http://www.yinqi.org/Content.aspx?value=31', '下載，請將報名表填妥'],
  ['https://example.org/中文活動', '（招生資訊）'],
  ['https://example.org/中文活動', '。歡迎參加'],
  ['https://wa.me/60102750916', '\u2060\ufffd'],
  ['https://example.org/apply', '👉報名'],
  ['https://www.opentix.life/event/1469119136332124163', '(12月15日啟售)']
]

describe('網址切割：三個地方同一套規則', function () {
  KEEP.forEach((u) => it('中文是網址的一部分，完整保留：' + u, function () {
    expect(three(u)).to.deep.equal(all(u))
    expect(three(u + ' 歡迎參加')).to.deep.equal(all(u))
  }))
  CUT.forEach(([u, after]) => it('後面接說明文字，不算進網址：' + u + after, function () {
    expect(three(u + after)).to.deep.equal(all(u))
  }))

  it('中文網域保留；中文不成網域的不算', function () {
    expect(three('http://www.歌仔戲.tw/節目')).to.deep.equal(all('http://www.歌仔戲.tw/節目'))
    expect(firstHttpUrl('http://更新中')).to.equal(null)
    expect(firstHttpUrl('http://直接到某某民宿即可')).to.equal(null)
    expect(inText('網站 http://更新中')).to.deep.equal([])
  })

  it('已知限制（跟以前一樣，改規則時會看到）：分不出來的保留整串', function () {
    expect(trimUrlText('https://example.org/apply/請報名')).to.equal('https://example.org/apply/請報名')
    expect(trimUrlText('http://example.org/a.php?page=1專訪他們')).to.equal('http://example.org/a.php?page=1專訪他們')
  })

  it('沒有網址、空值：null', function () {
    for (const v of ['沒有網址', '', null, undefined, 'http://']) expect(firstHttpUrl(v), String(v)).to.equal(null)
  })
})

describe('報名網址欄 safeHttpHref', function () {
  it('整欄是網址：中文全部保留，前後空白和看不見的字元去掉', function () {
    expect(safeHttpHref(' https://www.hkbts.edu.hk/waec/綜合聲樂研習 ')).to.equal('https://www.hkbts.edu.hk/waec/綜合聲樂研習')
    expect(safeHttpHref('https://church611.org/611學房')).to.equal('https://church611.org/611學房')
    expect(safeHttpHref('https://wa.me/60102750916\u2060\ufffd')).to.equal('https://wa.me/60102750916')
    expect(safeHttpHref('HTTPS://a.org')).to.equal('HTTPS://a.org')
  })
  it('不是 http／https 的都不放行', function () {
    for (const v of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', '\u200bjavascript:alert(1)', 'data:text/html,x',
      'vbscript:x', '//evil.example', 'www.example.org', 'a@b.org', 'https://', 'https://a.org b', '', null, undefined, {}]) {
      expect(safeHttpHref(v), String(v)).to.equal(null)
    }
  })
})

describe('單則頁報名按鈕（直接跑 renderRegisterInfo）', function () {
  const mod = require('src/shared/components/PostDetailComponent')
  const Post = mod.default || mod
  const draw = (url) => {
    const detail = { url, openDate: moment().subtract(1, 'day').toISOString(), closeDate: moment().add(1, 'day').toISOString() }
    return ReactDOMServer.renderToStaticMarkup(Post.prototype.renderRegisterInfo.call({ props: {} }, detail))
  }
  it('http 網址照常有按鈕，帶 rel=noopener', function () {
    const out = draw('https://example.org/中文活動')
    expect(out).to.contain('href="https://example.org/中文活動"')
    expect(out).to.contain('rel="noopener noreferrer"')
  })
  it('javascript: 不畫按鈕', function () {
    expect(draw('javascript:alert(1)')).to.equal('<div></div>')
  })
})

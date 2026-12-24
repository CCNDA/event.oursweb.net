// B4（小薇 12/23 工單 R-vera-1223-01）：列表、月曆頁共用的 head 片段
// 只給畫面閱讀器、不佔版面的標題（跟首頁原本的 H1 同一個寫法）
export const SR_ONLY = {
  position: 'absolute', width: 1, height: 1, margin: -1, padding: 0,
  overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0
}

// 分享預覽：站方預設圖＋這一頁的描述（FB／LINE 讀 og:image、og:description）
export function pageOgMeta (host, description) {
  const meta = [{ 'property': 'og:type', 'content': 'website' }]
  if (host) meta.push({ 'property': 'og:image', 'content': `https://${host}/images/oursevents@2x.png` })
  if (description) meta.push({ 'property': 'og:description', 'content': description })
  return meta
}

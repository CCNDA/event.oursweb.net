import counterpart from 'counterpart'

// 無障礙用的文字（aria-label、alt、讀屏專用字）（Asana 1221811362088162）
// 伺服器端每個請求有自己的 translator（放在 React context，照 Accept-Language 選語系）；
// 直接叫全域 counterpart 在伺服器端會落到 en，跟畫面上其他中文不一致，瀏覽器接手時文字也對不起來。
// 有 context.translator 就用它，沒有（瀏覽器端、測試）才退回全域 counterpart，跟 Translate 元件同一套。
export function a11yText (context, key, opts) {
  const translator = context && context.translator
  if (translator && typeof translator.translate === 'function') {
    return translator.translate(key, opts)
  }
  return counterpart(key, opts)
}

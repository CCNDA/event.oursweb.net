import { originLocaleName, supportedList } from 'shared/utils/locale-utils'

export function TranslatorInit (defaultLocale) {
  const Translator = require('counterpart').Instance
  // 沒有 Accept-Language（GPTBot 等爬蟲）→ 用網站預設語系（繁中），不要落到 counterpart 的 en
  const lang = originLocaleName(defaultLocale) || supportedList[0]
  const translator = new Translator()
  supportedList.forEach((locale) => {
    translator.registerTranslations(locale, require('shared/i18n/' + locale))
  })
  translator.setFallbackLocale(supportedList[0])
  translator.setLocale(lang)

  return { translator, lang }
}

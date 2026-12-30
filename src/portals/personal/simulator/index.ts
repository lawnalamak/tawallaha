/** خادم محاكى للاختبار البصري والرحلات دون خادم. لا يُستورد إلا في `--mode simulator`. */
import { demoGateway } from '../data/demo'
import { idb } from '../data/idb'
import { LANGUAGES, type Lang } from '../i18n'
import { words } from './words'

export async function simulatorGateway() {
  await Promise.all(
    Object.entries(words).map(async ([lang, extra]) =>
      Object.assign(await LANGUAGES[lang as Lang].load(), extra),
    ),
  )
  return demoGateway(idb, { arabic: () => document.documentElement.lang === 'ar' })
}

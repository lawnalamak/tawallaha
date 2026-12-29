import type { CommandInput } from '../../../../shared/contracts/personal'
import { useStore } from '../data/store'
import { usePrefs } from './prefs'

/** ينفذ أمرًا ويبلّغ المستخدم إذا فشل. يرجع true عند النجاح. */
export function useAct() {
  const { send } = useStore()
  const { toast } = usePrefs()
  return async (command: CommandInput) => {
    const result = await send(command)
    if (result === 'network') toast('errNetwork')
    if (result === 'rejected') toast('errRejected')
    if (result === 'changed') toast('offerChanged')
    return result === 'ok'
  }
}

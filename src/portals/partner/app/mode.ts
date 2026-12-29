/** True only in the `--mode simulator` test build. Screens for demo data are left out otherwise. */
export const SIMULATOR = import.meta.env.MODE === 'simulator'

/** True inside the installed Android or iOS app: its shell sets `window.Capacitor` before we run. */
export const NATIVE = !!(window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  ?.isNativePlatform?.()

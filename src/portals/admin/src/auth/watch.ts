import { ApiError, type AdminApi, type ApiErrorCode } from '../../../../../shared/contracts/admin/index.js'

/**
 * Reports every failed call, whichever screen made it. `begin` is called when the request starts, so that an answer
 * arriving after the session it belonged to has ended can be told apart and ignored.
 */
export function watchSession(api: AdminApi, begin: () => (code: ApiErrorCode) => void): AdminApi {
  return new Proxy(api, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        const report = begin()
        return (value.apply(target, args) as Promise<unknown>).catch((error: unknown) => {
          report(error instanceof ApiError ? error.code : 'server')
          throw error
        })
      }
    },
  })
}

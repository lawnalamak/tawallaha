import { PartnerError, type ErrorCode } from '../../shared/contracts/partner'

export class ApiError extends Error {
  constructor(
    public status: number,
    public error: string,
  ) {
    super(error)
  }
}

const STATUS: Record<ErrorCode, number> = {
  invalid: 422,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  expired: 410,
  rate_limited: 429,
  unavailable: 503,
  network: 500,
}

/** A rule shared with the portal refused the write. */
export const fromRule = (e: PartnerError) => new ApiError(STATUS[e.code], e.message)

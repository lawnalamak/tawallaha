/** Time-based one-time codes (RFC 6238) as authenticator apps expect them. Contains no secrets. */
export const TOTP_ISSUER = 'Tawallaha Admin'

/** Base32 without padding, at least 160 bits. */
export const isTotpSecret = (value: unknown): value is string => typeof value === 'string' && /^[A-Z2-7]{32,}$/.test(value)

/** What the QR code carries. Built in the browser; never fetch it or put it in a link to another site. */
export const otpauthUri = (email: string, secret: string) =>
  `otpauth://totp/${encodeURIComponent(TOTP_ISSUER)}:${encodeURIComponent(email)}`
  + `?secret=${secret}&issuer=${encodeURIComponent(TOTP_ISSUER)}&algorithm=SHA1&digits=6&period=30`

/** One way of splitting a message into words and numbers, shared by the value checks. */
import { fold } from './target.js'

export const digits = (text: string) =>
  text.replace(/[٠-٩۰-۹०-९০-৯]/g, (d) => {
    const code = d.charCodeAt(0)
    const zero = [0x660, 0x6f0, 0x966, 0x9e6].find((z) => code >= z && code <= z + 9)!
    return String(code - zero)
  })

const read = (text: string) =>
  digits(fold(text))
    .replace(/(\d)[,٬،](?=\d{3}(?!\d))/g, '$1')
    .replace(/٫/g, '.')
    .replace(/don't/g, 'dont')
    .replace(/(?<![\p{L}])([ap])\.m\.?/gu, '$1m')

export const tokenize = (text: string) =>
  read(text).match(/\d+(?:\.\d+)?|[\p{L}\p{M}]+|[^\s\p{L}\p{M}\d]/gu) ?? []

export const list = (text: string) => fold(text).split(' ')

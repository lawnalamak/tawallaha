// @ts-ignore -- installed by this package; the repository root type-checks this folder without it.
import { encode } from 'uqr'

/** Drawn in the page itself: the text never leaves the browser. Always dark on white, whatever the theme. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 4 })
  let path = ''
  data.forEach((row: boolean[], y: number) => row.forEach((dark: boolean, x: number) => { if (dark) path += `M${x} ${y}h1v1h-1z` }))
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label={label} data-testid="qr">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

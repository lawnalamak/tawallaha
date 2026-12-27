import { useState } from 'react'
import { useI18n } from '../lib/i18n.js'

export interface Point { label: string; value: number; link?: string }

/** Single-series magnitude chart: one hue, hover detail, and a table view. */
export function Columns({ points, format }: { points: Point[]; format: (n: number) => string }) {
  const { L } = useI18n()
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState<number>()
  const max = Math.max(...points.map((p) => p.value), 0)
  const shown = hover === undefined ? undefined : points[hover]
  return (
    <div>
      <div className="row between">
        <p className="muted readout">{shown ? `${shown.label}: ${format(shown.value)}` : `${L('الأعلى', 'Max')}: ${format(max)}`}</p>
        <button className="link" onClick={() => setTable(!table)}>
          {table ? L('عرض الرسم', 'Chart') : L('عرض الجدول', 'Table')}
        </button>
      </div>
      {table ? (
        <div className="scroll short">
          <table>
            <tbody>
              {points.map((p) => (
                <tr key={p.label}>
                  <td>{p.label}</td>
                  <td>{format(p.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="columns" onMouseLeave={() => setHover(undefined)}>
            {points.map((p, i) => (
              <button key={p.label} className="column" aria-label={`${p.label}: ${format(p.value)}`} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => (p.link ? (location.hash = p.link) : setHover(i))}>
                <span style={{ height: max ? `${(p.value / max) * 100}%` : 0 }} />
              </button>
            ))}
          </div>
          <div className="row between muted small">
            <span>{points[0]?.label}</span>
            <span>{points.at(-1)?.label}</span>
          </div>
        </>
      )}
    </div>
  )
}

export function Bars({ points, format }: { points: Point[]; format: (n: number) => string }) {
  const max = Math.max(...points.map((p) => p.value), 0)
  return (
    <ul className="bars">
      {points.map((p) => (
        <li key={p.label}>
          <a href={p.link}>
            <span>{p.label}</span>
            <span className="track">
              <span style={{ width: max ? `${(p.value / max) * 100}%` : 0 }} />
            </span>
            <b>{format(p.value)}</b>
          </a>
        </li>
      ))}
    </ul>
  )
}

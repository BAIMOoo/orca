import { cn } from '@/lib/class-names'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import './fork-motion.css'

export type OdometerNumberProps = {
  value: number
  locale?: string | string[]
  formatOptions?: Intl.NumberFormatOptions
  prefix?: string
  suffix?: string
  className?: string
}

export function OdometerNumber({
  value,
  locale,
  formatOptions,
  prefix = '',
  suffix = '',
  className
}: OdometerNumberProps) {
  const reduced = usePrefersReducedMotion()
  const formatter = new Intl.NumberFormat(locale, formatOptions)
  const formatted = formatter.format(value)
  const text = prefix + formatted + suffix
  const classes = cn('orca-fm-odometer tabular-nums', className)
  if (reduced || !Number.isFinite(value)) {
    return <span className={classes}>{text}</span>
  }

  const digitFormatter = new Intl.NumberFormat(locale, {
    useGrouping: false,
    numberingSystem: formatter.resolvedOptions().numberingSystem
  })
  const digits = Array.from({ length: 10 }, (_, digit) => digitFormatter.format(digit))
  const parts = formatter.formatToParts(value)
  const integerLength = parts.reduce(
    (length, part) => length + (part.type === 'integer' ? Array.from(part.value).length : 0),
    0
  )
  let integerPlace = integerLength
  const characters: { character: string; digit: number; key: string }[] = []
  for (const [partIndex, part] of parts.entries()) {
    for (const [index, character] of Array.from(part.value).entries()) {
      if (part.type === 'integer') {
        characters.push({
          character,
          digit: digits.indexOf(character),
          key: `integer-${integerPlace}`
        })
        integerPlace -= 1
      } else if (part.type === 'fraction') {
        characters.push({ character, digit: digits.indexOf(character), key: `fraction-${index}` })
      } else {
        characters.push({ character, digit: -1, key: `${part.type}-${partIndex}-${index}` })
      }
    }
  }

  return (
    <span className={classes}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="orca-fm-odometer-value">
        {prefix}
        {characters.map(({ character, digit, key }) => {
          return digit === -1 ? (
            <span key={key}>{character}</span>
          ) : (
            <span key={key} className="orca-fm-odometer-slot">
              <span
                className="orca-fm-odometer-wheel"
                style={{ transform: `translateY(-${digit * 10}%)` }}
              >
                {digits.map((glyph) => (
                  <span key={glyph}>{glyph}</span>
                ))}
              </span>
            </span>
          )
        })}
        {suffix}
      </span>
    </span>
  )
}

import { Link } from 'react-router-dom'
import { getLogo } from '../lib/themes'

/**
 * DayGuide mark: a guiding star with a sun centre.
 *
 * The badge uses the equipped logo colour (from the shop) with a safe fallback
 * to the theme surface/text tokens so it stays legible on every palette.
 */
export function Logo({ compact = false, logoSlug }: { compact?: boolean; logoSlug?: string | null }) {
  const logo = getLogo(logoSlug)
  return (
    <Link
      to="/"
      aria-label="DayGuide home"
      className="focus-ring inline-flex items-center gap-2.5 rounded-lg"
    >
      <span
        className="grid h-9 w-9 place-items-center rounded-lg"
        style={{
          background: logoSlug && logo.slug !== 'logo-classic' ? logo.bg : 'var(--surface-2)',
          color: logoSlug && logo.slug !== 'logo-classic' ? logo.color : 'var(--text)',
        }}
        aria-hidden
      >
        <svg viewBox="0 0 100 100" className="h-[26px] w-[26px]" role="presentation">
          <path
            d="M50 4 C54 30 70 46 96 50 C70 54 54 70 50 96 C46 70 30 54 4 50 C30 46 46 30 50 4 Z"
            fill="currentColor"
          />
          <circle
            cx="50"
            cy="50"
            r="8.5"
            fill={logoSlug && logo.slug !== 'logo-classic' ? logo.bg : 'var(--surface-2)'}
          />
        </svg>
      </span>
      {compact ? null : (
        <span
          className="text-[1.35rem] font-normal leading-none tracking-tight"
          style={{ fontFamily: "'Abril Fatface', Georgia, serif" }}
        >
          DayGuide
        </span>
      )}
    </Link>
  )
}

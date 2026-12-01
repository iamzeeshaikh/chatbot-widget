// A lead's quality tier as a small chip (lib/leadtier.ts). Renders nothing for
// an unmarked lead. Light shades only: globals.css remaps them in dark mode.
import { LEAD_TIER_HINT, LEAD_TIER_LABEL, type LeadTier } from '@/lib/leadtiercore'

const STYLE: Record<LeadTier, string> = {
  1: 'bg-emerald-100 border-emerald-300 text-emerald-700',
  2: 'bg-blue-100 border-blue-300 text-blue-700',
  3: 'bg-amber-100 border-amber-300 text-amber-700',
}

export default function TierChip({ tier }: { tier?: LeadTier | null }) {
  if (tier !== 1 && tier !== 2 && tier !== 3) return null
  return (
    <span title={`${LEAD_TIER_LABEL[tier]} — ${LEAD_TIER_HINT[tier]}`} aria-label={`${LEAD_TIER_LABEL[tier]}, ${LEAD_TIER_HINT[tier]}`}
      className={`inline-flex shrink-0 items-center rounded border px-1 text-[10px] font-bold leading-4 tabular-nums ${STYLE[tier]}`}>
      T{tier}
    </span>
  )
}

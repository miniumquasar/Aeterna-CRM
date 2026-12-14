/**
 * The risk score's bands, for both processes: where high, medium and low
 * start, and the band a score falls in. Pure, with no channels: the bands'
 * names, labels and tones, the points each reason carries, the request and
 * response shapes and the channels stay in the contract
 * (src/shared/contracts/analytics.ts), which re-exports everything here.
 */
import type { RiskBand } from '../contracts/analytics'

/** High from 45, medium from 25, low above 0, clear at 0. */
export const RISK_THRESHOLDS = { high: 45, medium: 25 } as const

export const riskBandFor = (score: number): RiskBand => (score >= RISK_THRESHOLDS.high ? 'high' : score >= RISK_THRESHOLDS.medium ? 'medium' : score > 0 ? 'low' : 'clear')

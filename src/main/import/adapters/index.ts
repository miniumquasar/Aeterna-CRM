import type { ImportAdapter, SourceFile } from '../core/canonical'
import { dynamicMasterV2 } from './dynamic-master-v2'

/**
 * Registered import adapters. To support a new source (a CSV layout, a Xero
 * export, the Companies House API…), implement ImportAdapter in its own file
 * and add it here. Nothing else changes.
 */
export const ADAPTERS: readonly ImportAdapter[] = [dynamicMasterV2]

export function getAdapter(id: string): ImportAdapter | undefined {
  return ADAPTERS.find((a) => a.id === id)
}

/** Picks the adapter most confident it can read the file (≥ 0.5), if any. */
export async function detectAdapter(file: SourceFile): Promise<ImportAdapter | null> {
  let best: ImportAdapter | null = null
  let score = 0
  for (const a of ADAPTERS) {
    if (!a.extensions.some((ext) => file.name.toLowerCase().endsWith(ext))) continue
    const s = await a.detect(file)
    if (s > score) {
      best = a
      score = s
    }
  }
  return score >= 0.5 ? best : null
}

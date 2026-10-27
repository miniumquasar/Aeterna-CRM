/**
 * Registered import adapters. To support a new source (a CSV layout, another
 * practice's workbook…), implement ImportAdapter in its own file and add it
 * here. Nothing else changes.
 */
import type { ImportAdapter, SourceFile } from '../core/canonical'
import { masterWorkbook } from './master-workbook'

export const ADAPTERS: readonly ImportAdapter[] = [masterWorkbook]

export function getAdapter(id: string): ImportAdapter | undefined {
  return ADAPTERS.find((a) => a.id === id)
}

/** Picks the adapter most confident it can read the file (at least 0.5), if any. */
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

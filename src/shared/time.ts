/** A length of time in plain words: "30 minutes", "1 hour", "20 seconds". */
export function spokenDuration(seconds: number): string {
  const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`
  if (seconds > 0 && seconds % 3600 === 0) return plural(seconds / 3600, 'hour')
  if (seconds > 0 && seconds % 60 === 0) return plural(seconds / 60, 'minute')
  return plural(seconds, 'second')
}

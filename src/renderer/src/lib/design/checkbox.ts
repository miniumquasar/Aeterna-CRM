/**
 * The tick box's dash (docs/03_UI_Spec.md §7.1: a design-system primitive's
 * ephemeral state and effects live in its hook under lib/design/, and the
 * primitive calls it as its own container). `components/ui/Checkbox.tsx`
 * gives the ref useIndeterminate returns to its input.
 *
 * A checkbox's `indeterminate` is a property of the input, not an attribute,
 * so it is set on the element itself and kept in step with the prop.
 */
import { useEffect, useRef, type RefObject } from 'react'

/** @param indeterminate  Some, not all, of a group is ticked. */
export function useIndeterminate(indeterminate: boolean): RefObject<HTMLInputElement> {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate
  }, [indeterminate])
  return ref
}

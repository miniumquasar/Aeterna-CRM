/**
 * The tag picker (block 11B, 08 §5.3; 02_AppFlow §13.12): the practice's
 * tags for one file or many, with the tax years and New tag. Owned by the
 * files domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useTagPicker() holds the
 * list, the ticks and the save, and TagPickerView draws what it returns.
 */
import { TagPickerView } from './TagPickerView'
import { useTagPicker, type TagPickerProps } from './useTagPicker'

export type { TagPickerProps } from './useTagPicker'

export function TagPicker(props: TagPickerProps): JSX.Element {
  return <TagPickerView {...useTagPicker(props)} />
}

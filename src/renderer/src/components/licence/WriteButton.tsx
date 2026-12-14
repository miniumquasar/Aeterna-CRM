/**
 * A button that saves something, for any screen: a GlassButton that, while
 * AETERNA CRM is read-only, stays where it is and says why instead of
 * failing — muted, still reachable by Tab, with the reason on hover and on
 * focus, and a pressed explains it with a way to the Licence screen.
 *
 *   <WriteButton variant="primary" icon={Plus} onClick={add}>Add client</WriteButton>
 *
 * It takes every GlassButton prop. While the licence status is still being
 * read it behaves as a plain button (the main process refuses a save anyway).
 */
import { forwardRef } from 'react'
import { navigate } from '../../stores/router'
import { GlassButton, Tooltip, type GlassButtonProps } from '../ui'
import { toast } from '@renderer/stores/toast'
import { cx } from '../../lib/cx'
import { useReadOnly } from './useLicence'

export const WriteButton = forwardRef<HTMLButtonElement, GlassButtonProps>(function WriteButton({ onClick, className, type = 'button', ...rest }, ref) {
  const { readOnly, reason } = useReadOnly()
  if (!readOnly || !reason) return <GlassButton ref={ref} type={type} onClick={onClick} className={className} {...rest} />
  return (
    <Tooltip content={reason}>
      <GlassButton
        ref={ref}
        {...rest}
        type="button"
        aria-disabled="true"
        data-read-only="true"
        className={cx('cursor-not-allowed opacity-50', className)}
        onClick={(e) => {
          e.preventDefault()
          toast.info('Nothing can be changed while AETERNA CRM is read-only', {
            description: reason,
            action: { label: 'Open Licence', onClick: () => navigate('licence') }
          })
        }}
      />
    </Tooltip>
  )
})

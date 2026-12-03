/**
 * The first-run wizard's Firm details step, drawn: the firm's name, then its
 * address and contact details if they are to hand, a note that the
 * references can wait for Settings → Firm details, the step's alert line and
 * Continue. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useFirmStep(). Owned by the auth
 * domain.
 */
import { ArrowRight, Info } from 'lucide-react'
import { GlassButton } from '@renderer/components/ui'
import { focusMarked } from '@renderer/lib/focus'
import { FirmFields } from '@renderer/screens/auth/firm/FirmFields'
import type { FirmStepState } from './useFirmStep'

export function FirmStepView(v: FirmStepState): JSX.Element {
  // Each step replaces the one before it, so its form takes the focus to its marked field.
  return (
    <form
      ref={focusMarked}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        v.submit()
      }}
      className="flex flex-col gap-6"
    >
      <FirmFields fields={v.nameFields} values={v.values} onChange={v.change} touched={v.touched} onBlur={v.blur} serverError={v.serverError} firstFocus="name" testIds={{ name: 'setup-firm-name' }} columns={1} />
      <FirmFields fields={v.contactFields} values={v.values} onChange={v.change} touched={v.touched} onBlur={v.blur} serverError={v.serverError} heading="Address and contact, if you have them to hand" />
      <p className="flex items-start gap-2 text-xs text-fg-subtle">
        <Info size={14} aria-hidden className="mt-px shrink-0" />
        The company number, VAT number, UTR and PAYE reference go in Settings → Firm details whenever suits.
      </p>
      {v.formError && (
        <p role="alert" className="text-sm text-danger">
          {v.formError}
        </p>
      )}
      <div className="flex justify-end">
        <GlassButton type="submit" variant="primary" icon={ArrowRight} iconPosition="end" loading={v.saving}>
          Continue
        </GlassButton>
      </div>
    </form>
  )
}

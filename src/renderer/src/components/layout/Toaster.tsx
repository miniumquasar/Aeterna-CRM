/**
 * Mounted once, in App: the toasts in stores/toast.ts, drawn by ToastStack.
 *
 * The container for the design system's toasts: it reads the app-wide queue
 * and dismisses a card, so it lives here rather than in components/ui, whose
 * ToastStack only draws what it is given (03_UI_Spec §7.1; OD-121 (a),
 * P3.170o). ToastStack comes from ui/Toast because the design system's index
 * hands out neither it nor this host (P3.170t).
 */
import { toast, useToasts } from '../../stores/toast'
import { ToastStack } from '../ui/Toast'

export function Toaster(): JSX.Element {
  return <ToastStack items={useToasts()} onDismiss={toast.dismiss} />
}

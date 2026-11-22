/**
 * Catches a render error above the route screen (GAP-AF-01): the Gate, the
 * sign-in screen, the setup wizard, the dialog and toast hosts. Instead of an
 * empty window it shows a plain message with Try again, which draws the part
 * afresh, and Restart AETERNA CRM, which reloads the window as the main
 * process does after a crash (src/main/app/window.ts). The error is saved as
 * a crash report on this PC with the route id only (reportError, P3.10).
 *
 * `fallback="none"` is for a host that has nothing to show on its own (the
 * dialog and toast hosts): it logs the error and draws nothing, so the rest
 * of the app keeps working; the host comes back when the window restarts.
 */
import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react'
import { RefreshCw, RotateCcw } from 'lucide-react'
import { PRODUCT_NAME } from '@shared/product'
import { reportError } from '../../lib/reportError'
import { useRouter } from '../../stores/router'
import { GlassButton, LoadProblem } from '../ui'
import { FullScreen } from './FullScreen'

interface Props {
  /** What failed, for the title: "AETERNA CRM", "Sign-in", "Setup". */
  part: string
  /** 'screen' (default): the message over the colour field; 'none': nothing. */
  fallback?: 'screen' | 'none'
  /** Restart AETERNA CRM; the window reloads unless a caller says otherwise. */
  onRestart?: () => void
  children: ReactNode
}

interface State {
  failed: boolean
  /** Bumped by Try again, so the part is drawn from scratch. */
  attempt: number
}

function reloadWindow(): void {
  window.location.reload()
}

export class RootBoundary extends Component<Props, State> {
  override state: State = { failed: false, attempt: 0 }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`${this.props.part} failed to draw`, error, info.componentStack)
    void reportError('boundary', error, `/${useRouter.getState().location.id}`)
  }

  private readonly retry = (): void => {
    this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }))
  }

  override render(): ReactNode {
    if (!this.state.failed) return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>
    if (this.props.fallback === 'none') return null
    const restart = this.props.onRestart ?? reloadWindow
    return (
      <FullScreen>
        <div data-root-boundary={this.props.part}>
          <LoadProblem
            title={`${this.props.part} ran into a problem`}
            message={`Something went wrong while showing this. Try again; if it keeps happening, restart ${PRODUCT_NAME}. Nothing you saved has been lost.`}
          />
          <div className="mt-4 flex justify-center gap-3">
            <GlassButton icon={RefreshCw} onClick={this.retry}>
              Try again
            </GlassButton>
            <GlassButton variant="primary" icon={RotateCcw} onClick={restart}>
              Restart {PRODUCT_NAME}
            </GlassButton>
          </div>
        </div>
      </FullScreen>
    )
  }
}

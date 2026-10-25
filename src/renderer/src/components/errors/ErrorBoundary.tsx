import { Component, type ErrorInfo, type ReactNode } from 'react'
import { GlassCard } from '@aether/primitives/GlassCard'
import { GlassButton } from '@aether/primitives/GlassButton'
import { reportProblem } from '@renderer/components/problems/ProblemReport'

interface ErrorBoundaryProps {
  children: ReactNode
  errorBoundaryName: string
  fallback?: ReactNode
  onReset?: () => void
}

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
  /** Where in the window it failed (React's component stack), for the problem report. */
  componentStack: string | null
}

/**
 * The Resilience Layer — multi-tier error boundary.
 *
 * Deploy at three levels:
 *   - Global (App.tsx)            — final safety net against white screen
 *   - Module (feature containers) — isolates a feature failure
 *   - Micro  (high-risk widgets)  — catches a single card from breaking
 *
 * Error Boundaries must be class components — getDerivedStateFromError
 * has no hook equivalent as of React 18.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false, error: null, componentStack: null }

  public static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error }
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const name = this.props.errorBoundaryName
    const payload = {
      boundary: name,
      message: error.message,
      stack: error.stack,
      componentStack: errorInfo.componentStack
    }
    // eslint-disable-next-line no-console
    console.error(`[Boundary: ${name}]`, payload)
    this.setState({ componentStack: errorInfo.componentStack ?? null })
    // Saved on this PC only (crash-reports folder), for "copy for support".
    // Never sent anywhere; a failure here must not raise a second error.
    window.api
      ?.sendCrashReport({
        message: `[${name}] ${error.message}`,
        stack: [error.stack, errorInfo.componentStack].filter(Boolean).join('\n'),
        includeSystemInfo: true
      })
      .catch(() => undefined)
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, error: null, componentStack: null })
    this.props.onReset?.()
  }

  private handleReport = (): void => {
    const { error, componentStack } = this.state
    const name = this.props.errorBoundaryName
    reportProblem({
      kind: 'error',
      where: name === 'Global' ? 'The whole window' : `The ${name} screen or panel`,
      summary: error ? `${name}: ${error.message}` : `${name} stopped working`,
      error: error ? { message: error.message, name: error.name, stack: [error.stack, componentStack].filter(Boolean).join('\n') } : undefined
    })
  }

  public render(): ReactNode {
    if (!this.state.hasError) return this.props.children

    if (this.props.fallback) return this.props.fallback

    const isGlobal = this.props.errorBoundaryName === 'Global'

    return (
      <div className="flex items-center justify-center p-6 min-h-[200px]">
        <GlassCard glow="none" className="p-8 max-w-lg w-full border-red-500/30">
          <h3 className="text-xl font-light text-white mb-3 tracking-tight">
            {isGlobal ? 'Something went wrong' : 'This part of the window stopped working'}
          </h3>
          <p className="text-sm text-white/60 font-light leading-relaxed mb-6">
            {isGlobal
              ? 'Your work up to now is saved. Try again, or reload the window. Please report it, so it can be fixed in an update.'
              : 'The rest of the app still works, and your work up to now is saved. Try again, and please report it, so it can be fixed in an update.'}
          </p>

          {this.state.error && (
            <pre tabIndex={0} aria-label="The error" className="text-[11px] text-red-200/80 bg-red-500/5 border border-red-500/20 rounded-lg p-3 mb-6 overflow-x-auto max-h-32 whitespace-pre-wrap break-words">
              {this.state.error.message}
            </pre>
          )}

          <div className="flex flex-wrap gap-3">
            <GlassButton variant="primary" size="sm" onClick={this.handleReset}>
              Try again
            </GlassButton>
            <GlassButton variant="secondary" size="sm" onClick={this.handleReport} data-testid="boundary-report">
              Report this problem
            </GlassButton>
            {isGlobal && (
              <GlassButton variant="secondary" size="sm" onClick={() => window.location.reload()}>
                Reload the window
              </GlassButton>
            )}
          </div>
        </GlassCard>
      </div>
    )
  }
}

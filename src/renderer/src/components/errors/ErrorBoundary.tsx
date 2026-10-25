import { Component, type ErrorInfo, type ReactNode } from 'react'
import { GlassCard } from '@aether/primitives/GlassCard'
import { GlassButton } from '@aether/primitives/GlassButton'

interface ErrorBoundaryProps {
  children: ReactNode
  errorBoundaryName: string
  fallback?: ReactNode
  onReset?: () => void
}

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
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
  public state: ErrorBoundaryState = { hasError: false, error: null }

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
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
    this.setState({ hasError: false, error: null })
    this.props.onReset?.()
  }

  public render(): ReactNode {
    if (!this.state.hasError) return this.props.children

    if (this.props.fallback) return this.props.fallback

    const isGlobal = this.props.errorBoundaryName === 'Global'

    return (
      <div className="flex items-center justify-center p-6 min-h-[200px]">
        <GlassCard glow="none" className="p-8 max-w-lg w-full border-red-500/30">
          <div className="text-[10px] text-red-400/80 tracking-[0.3em] uppercase font-light mb-2">
            Module Failure
          </div>
          <h3 className="text-xl font-light text-white mb-3 tracking-tight">
            {isGlobal ? 'AETERNA core encountered an error' : `${this.props.errorBoundaryName} is offline`}
          </h3>
          <p className="text-sm text-white/50 font-light leading-relaxed mb-6">
            {isGlobal
              ? 'The root container failed to render. You can attempt to recover, or restart the application if the error persists.'
              : 'This module has been isolated to protect the rest of the system. Other modules remain operational.'}
          </p>

          {this.state.error && (
            <pre className="text-[10px] text-red-300/70 bg-red-500/5 border border-red-500/20 rounded-lg p-3 mb-6 overflow-x-auto max-h-32">
              {this.state.error.message}
            </pre>
          )}

          <div className="flex gap-3">
            <GlassButton variant="primary" size="sm" onClick={this.handleReset}>
              Attempt Recovery
            </GlassButton>
            {isGlobal && (
              <GlassButton
                variant="secondary"
                size="sm"
                onClick={() => window.location.reload()}
              >
                Reload Core
              </GlassButton>
            )}
          </div>
        </GlassCard>
      </div>
    )
  }
}

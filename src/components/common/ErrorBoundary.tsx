import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public override state: ErrorBoundaryState = {
    hasError: false,
  };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[pchess] Unhandled render error:', error, info.componentStack);
  }

  private readonly handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  public override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[100dvh] w-full items-center justify-center bg-canvas px-6 text-center text-ink">
          <div className="w-full max-w-sm space-y-4 rounded-[var(--radius-lg)] border border-danger/35 bg-surface p-6 shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-danger/15 text-danger">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h1 className="text-base font-extrabold text-ink">Algo deu errado</h1>
              <p className="text-xs text-ink-secondary">
                Ocorreu um erro inesperado na interface. Seu progresso local continua salvo.
              </p>
            </div>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[var(--radius-sm)] bg-accent px-4 text-sm font-bold text-[#171614] hover:opacity-95"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Recarregar</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

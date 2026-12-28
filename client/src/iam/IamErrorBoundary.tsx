import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

interface IamErrorBoundaryProps {
  sectionName: string;
  children: ReactNode;
}

interface IamErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Narrowly-scoped React error boundary protecting IAM workspace navigation
 * and surrounding dashboard routes from isolated rendering failures.
 */
export class IamErrorBoundary extends Component<
  IamErrorBoundaryProps,
  IamErrorBoundaryState
> {
  state: IamErrorBoundaryState = {
    hasError: false,
    message: "",
  };

  static getDerivedStateFromError(error: Error): IamErrorBoundaryState {
    return {
      hasError: true,
      message:
        error instanceof Error && error.message
          ? error.message
          : "An unexpected rendering error occurred while loading this IAM section.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      `[IAM:${this.props.sectionName}] UI render failure:`,
      error.message,
      info.componentStack,
    );
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 p-6 text-sm"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" />
            <div className="space-y-2">
              <h3 className="font-display text-base font-semibold text-foreground">
                Unable to display IAM {this.props.sectionName} section
              </h3>
              <p className="text-xs text-muted-foreground">
                {this.state.message}
              </p>
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, message: "" })}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
              >
                <RefreshCw className="size-3.5" />
                Retry Section
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

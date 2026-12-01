import { Button } from "@heroui/react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { useLocation } from "react-router";
import { reportError } from "../monitoring";

type Props = { children: ReactNode; resetKey: string };
type State = { error: Error | null };

/** Catches a page that crashes while rendering, so the rest of the app keeps working. */
class Boundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("A page failed to render", error, info.componentStack);
    reportError(error, info.componentStack);
  }

  componentDidUpdate(previous: Props) {
    // Going to another page tries again.
    if (previous.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid min-h-0 flex-1 place-items-center p-(--page-gutter)">
        <div
          role="alert"
          className="flex w-full max-w-[400px] flex-col gap-3 rounded-(--radius-12) border border-(--border-default) bg-(--bg-surface) p-5"
        >
          <h1 className="type-card-title text-(--text-primary)">This page ran into a problem</h1>
          <p className="type-body text-(--text-secondary)">
            Your data is safe. Try again, or go to another page from the sidebar.
          </p>
          <div className="flex gap-2">
            <Button size="sm" onPress={() => this.setState({ error: null })}>
              Try again
            </Button>
            <Button size="sm" variant="secondary" onPress={() => window.location.reload()}>
              Reload
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

/** A calm fallback card in place of a page that fails, never a white screen. */
export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <Boundary resetKey={pathname}>{children}</Boundary>;
}

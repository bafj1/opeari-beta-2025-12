import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { isChunkLoadError, reloadOnceForChunkError } from '../../lib/chunkReload';

interface Props {
    children: ReactNode;
    pathname: string;
}

interface State {
    hasError: boolean;
    errorPathname: string | null;
}

class RouteErrorBoundaryInner extends Component<Props, State> {
    public state: State = {
        hasError: false,
        errorPathname: null
    };

    public static getDerivedStateFromError(_: Error): Partial<State> {
        return { hasError: true };
    }

    public static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
        // Reset once the user navigates away from the route that failed,
        // so one bad page cannot poison the rest of the session. Only the
        // error state clears — the children are not remounted.
        if (state.hasError && state.errorPathname !== null && state.errorPathname !== props.pathname) {
            return { hasError: false, errorPathname: null };
        }
        return null;
    }

    public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        if (import.meta.env.DEV) {
            console.error('Route Error:', error);
            console.error('Component Stack:', errorInfo.componentStack);
        }
        this.setState({ errorPathname: this.props.pathname });
        // A route chunk that vanished in a deploy (a stale tab) heals
        // with one guarded reload. If the guard blocks the reload, the
        // error screen below stays up instead of looping.
        if (isChunkLoadError(error)) {
            reloadOnceForChunkError();
        }
    }

    public render() {
        if (this.state.hasError) {
            return (
                <div className="p-4 text-center">
                    <h2 className="text-xl font-bold text-red-600 mb-2">Something went wrong.</h2>
                    <p className="text-gray-600">Please try refreshing the page.</p>
                    <button
                        onClick={() => window.location.reload()}
                        className="mt-4 px-4 py-2 bg-gray-100 rounded-lg hover:bg-gray-200"
                    >
                        Refresh Page
                    </button>
                </div>
            );
        }

        return this.props.children;
    }
}

// The boundary is rendered inside the Router (see App.tsx); this wrapper
// feeds it the current pathname so it can reset itself on navigation.
export default function RouteErrorBoundary({ children }: { children: ReactNode }) {
    const { pathname } = useLocation();
    return (
        <RouteErrorBoundaryInner pathname={pathname}>
            {children}
        </RouteErrorBoundaryInner>
    );
}

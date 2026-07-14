import { Component, type ReactNode } from 'react';

interface Props { children: ReactNode; }
interface State { error: Error | null; }

/** Last-resort catch: a render error must never leave the user staring at a
 *  blank page — reading data is all persisted, so a reload always recovers. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error): void {
    console.error('[Ligno] render crash:', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <h1>Algo deu errado</h1>
        <p>
          Sua biblioteca, progresso e anotações estão salvos.
          Recarregue para continuar de onde parou.
        </p>
        <p>{String(this.state.error.message || this.state.error)}</p>
        <button onClick={() => location.reload()}>Recarregar</button>
      </div>
    );
  }
}

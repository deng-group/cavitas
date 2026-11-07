import { Component, type ReactNode } from "react";

/** A failed embedded viewer reports through its own handle. */
export class Boundary extends Component<{ children: ReactNode; onError(error: Error): void }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { this.props.onError(error); }
  render() { return this.state.error ? <p role="alert">{this.state.error.message}</p> : this.props.children; }
}

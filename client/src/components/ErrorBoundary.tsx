import { Component, type ReactNode } from "react";
import { reportProblem } from "@/lib/report-problem";

/** Shows a way out instead of a blank page, and tells the admin page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  componentDidCatch(error: Error) {
    reportProblem("page", error);
  }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="wrap flex min-h-screen flex-col items-start justify-center py-16">
        <h1 className="display text-4xl text-brand">This page didn't load</h1>
        <p className="mt-4 text-lg">We've been told about it. Reloading usually fixes it.</p>
        <button type="button" onClick={() => window.location.reload()} className="btn mt-8">Reload the page</button>
      </div>
    );
  }
}

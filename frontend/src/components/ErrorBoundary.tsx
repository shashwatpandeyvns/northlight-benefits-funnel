import { Component } from 'react';
import type { ReactNode } from 'react';
import { Wordmark } from './brand';
import { Icon } from './icons';

/**
 * Last-resort screen for a render crash. Self-contained (does not use Shell, which may be what failed).
 * Logs nothing: error objects can carry form values, and the privacy rules forbid logging them.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-md rounded-hero bg-card p-8 text-center shadow-e2 ring-1 ring-line">
          <div className="flex justify-center">
            <Wordmark />
          </div>
          <span className="mx-auto mt-8 flex size-14 items-center justify-center rounded-full bg-dawn-soft text-ink">
            <Icon name="alert" className="size-7" />
          </span>
          <h1 className="mt-5 font-display text-title font-semibold text-ink">Something went wrong on our side</h1>
          <p className="mt-3 text-ink-2">
            Sorry about that. Your answers in this tab are kept. Reloading the page usually fixes it.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-7 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-control bg-brand px-6 text-lg font-semibold text-white shadow-e3 hover:bg-brand-strong"
          >
            <Icon name="refresh" className="size-5" />
            Reload the page
          </button>
        </div>
      </div>
    );
  }
}

import { captureAttribution } from './lib/attribution';
import { initEvents, track } from './lib/events';
import { initMeta } from './lib/meta';
import { currentPath } from './lib/router';

/** Runs once per page load, before the first render: attribution capture and URL cleanup, analytics, optional Pixel. */
export function bootstrap(): void {
  captureAttribution();
  initEvents();
  track('funnel_view', currentPath() === '/' ? 'start' : undefined);
  void initMeta();
}

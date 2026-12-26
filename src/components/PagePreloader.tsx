import { useEffect } from 'react';

/**
 * Non-blocking route/page preloader cleanup.
 * Ensures zero fullscreen blocking overlay delays first paint.
 */
export function PagePreloader() {
  useEffect(() => {
    const staticEl = document.getElementById('real-page-preloader');
    if (staticEl) {
      staticEl.remove();
    }
  }, []);

  return null;
}

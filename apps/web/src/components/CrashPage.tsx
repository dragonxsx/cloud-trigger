import { useEffect } from 'react';

import { pageTitle } from './usePageTitle';

export function CrashPage() {
  useEffect(() => {
    document.title = pageTitle('Something went wrong');
  }, []);

  return (
    <main className="ct-crash" role="alert">
      <h1>Something went wrong</h1>
      <p>This page stopped working. Reload it to try again; anything you had not saved is lost.</p>
      <p>
        <button type="button" onClick={() => window.location.reload()}>
          Reload the page
        </button>{' '}
        <a href="/">Go to the dashboard</a>
      </p>
    </main>
  );
}

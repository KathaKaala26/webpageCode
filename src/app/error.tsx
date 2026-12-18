"use client";

import { useEffect } from "react";

// Route-segment error boundary — catches anything an uncaught exception throws anywhere below
// the root layout (a page render, a Server Component data fetch, a Server Action that wasn't
// already caught) and shows a branded "something went wrong" screen with a retry button,
// instead of Next's generic "This page couldn't load" digest page.
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="container-kk flex min-h-[60vh] flex-col items-center justify-center gap-4 py-16 text-center">
      <h1 className="text-2xl font-semibold text-maroon">Something went wrong</h1>
      <p className="max-w-md text-sm text-ink-soft">
        That didn&apos;t load properly. Please try again — if it keeps happening, let us know what you were doing.
      </p>
      <button onClick={() => reset()} className="btn-primary h-10 px-6 text-sm">
        Try again
      </button>
      {error.digest && <p className="text-xs text-ink-soft">Reference: {error.digest}</p>}
    </div>
  );
}

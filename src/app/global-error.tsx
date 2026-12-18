"use client";

import { useEffect } from "react";

// Root-level error boundary — catches exceptions that error.tsx can't, because they're thrown
// by the root layout itself (not just a page). Must render its own <html>/<body> since the
// layout that would normally provide them is what failed. Deliberately plain inline styles
// (no Tailwind/globals.css dependency) so this still renders even if that failed to load too.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          display: "flex",
          minHeight: "100dvh",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "1rem",
          padding: "4rem 1rem",
          textAlign: "center",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <h1 style={{ fontSize: "1.5rem", fontWeight: 600, color: "#7a1f2b" }}>Something went wrong</h1>
        <p style={{ maxWidth: "28rem", fontSize: "0.875rem", color: "#6b6b6b" }}>
          That didn&apos;t load properly. Please try again — if it keeps happening, let us know what you were doing.
        </p>
        <button
          onClick={() => reset()}
          style={{
            height: "2.5rem",
            padding: "0 1.5rem",
            borderRadius: "9999px",
            border: "none",
            background: "#7a1f2b",
            color: "#fff",
            fontSize: "0.875rem",
            cursor: "pointer",
          }}
        >
          Try again
        </button>
        {error.digest && <p style={{ fontSize: "0.75rem", color: "#6b6b6b" }}>Reference: {error.digest}</p>}
      </body>
    </html>
  );
}

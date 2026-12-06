"use client";

import { useEffect } from "react";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-background bg-canvas-grid text-foreground">
      <div className="w-full max-w-md bg-card border-4 border-foreground p-6 shadow-[6px_6px_0px_0px_var(--foreground)] space-y-4">
        <span className="font-mono text-[10px] uppercase font-bold tracking-widest text-accent block">
          * SYS_ERR // RENDER FAILURE
        </span>
        <h1 className="font-display font-black text-2xl uppercase tracking-tighter">Something broke</h1>
        <p className="font-mono text-xs text-muted-foreground leading-relaxed">
          Your data is safe. Try again, and if this keeps happening, reload the page.
          {error.digest ? <span className="block mt-2 opacity-70">Ref: {error.digest}</span> : null}
        </p>
        <div className="flex gap-2 pt-2">
          <button
            onClick={reset}
            className="px-4 h-10 border-2 border-foreground bg-accent text-accent-foreground font-mono text-[10px] uppercase font-bold shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer"
          >
            Try again
          </button>
          <button
            onClick={() => window.location.reload()}
            className="px-4 h-10 border-2 border-foreground bg-muted text-foreground font-mono text-[10px] uppercase font-bold shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer"
          >
            Reload
          </button>
        </div>
      </div>
    </main>
  );
}

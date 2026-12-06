import Link from "next/link";

export default function NotFound() {
  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-background bg-canvas-grid text-foreground">
      <div className="w-full max-w-md bg-card border-4 border-foreground p-6 shadow-[6px_6px_0px_0px_var(--foreground)] space-y-4">
        <span className="font-mono text-[10px] uppercase font-bold tracking-widest text-accent block">
          * SYS_ERR // 404
        </span>
        <h1 className="font-display font-black text-2xl uppercase tracking-tighter">Nothing here</h1>
        <p className="font-mono text-xs text-muted-foreground leading-relaxed">
          This page doesn&apos;t exist or has moved.
        </p>
        <Link
          href="/"
          className="inline-flex items-center px-4 h-10 border-2 border-foreground bg-accent text-accent-foreground font-mono text-[10px] uppercase font-bold shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all"
        >
          Back to canvas
        </Link>
      </div>
    </main>
  );
}

// Shown instantly while the dashboard's server render (auth + data) completes,
// instead of a blank screen. Mirrors the sidebar + canvas layout.
export default function Loading() {
  return (
    <div
      className="flex flex-col lg:flex-row min-h-screen lg:h-screen bg-background text-foreground"
      aria-busy="true"
      aria-label="Loading your workspace"
    >
      <aside className="lg:w-72 border-b-2 lg:border-b-0 lg:border-r-2 border-foreground bg-card p-5 space-y-5">
        <div className="h-8 w-40 bg-muted animate-pulse" />
        <div className="space-y-2.5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-9 bg-muted animate-pulse" style={{ animationDelay: `${i * 80}ms` }} />
          ))}
        </div>
      </aside>

      <main className="flex-1 p-3 sm:p-6 space-y-6 bg-canvas-grid">
        <div className="flex justify-between items-center border-b border-foreground/10 pb-4">
          <div className="space-y-2">
            <div className="h-3 w-32 bg-muted animate-pulse" />
            <div className="h-7 w-56 bg-muted animate-pulse" />
          </div>
          <div className="hidden sm:flex gap-3">
            <div className="h-10 w-24 border-2 border-foreground/20 bg-muted animate-pulse" />
            <div className="h-10 w-10 border-2 border-foreground/20 bg-muted animate-pulse" />
            <div className="h-10 w-40 border-2 border-foreground/20 bg-muted animate-pulse" />
          </div>
        </div>

        <div className="h-36 border-2 border-foreground/20 bg-card animate-pulse" />

        <div className="grid gap-6" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))" }}>
          {[176, 126, 276, 126, 176, 126].map((h, i) => (
            <div
              key={i}
              className="border-2 border-foreground/20 bg-card animate-pulse"
              style={{ height: h, animationDelay: `${i * 60}ms` }}
            />
          ))}
        </div>
      </main>
    </div>
  );
}

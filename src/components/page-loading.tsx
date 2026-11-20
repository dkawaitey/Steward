export function PageLoading() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4">
      <div className="relative flex size-10 items-center justify-center">
        <span className="absolute inset-0 animate-ping rounded-full border border-brass/30" />
        <span className="size-2 rounded-full bg-brass" />
      </div>
      <span className="font-mono text-[10px] tracking-[0.2em] text-muted-foreground uppercase">
        opening ledger…
      </span>
    </div>
  );
}

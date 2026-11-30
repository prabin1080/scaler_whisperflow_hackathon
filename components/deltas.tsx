import { tagLabel, type Delta } from "@/lib/analysis/deltas";

const DIR: Record<Delta["direction"], { cls: string; icon: string; sr: string }> = {
  better: { cls: "text-good", icon: "▲", sr: "better" },
  worse: { cls: "text-bad", icon: "▼", sr: "worse" },
  same: { cls: "text-muted", icon: "=", sr: "no change" },
  neutral: { cls: "text-muted", icon: "", sr: "" },
};

export function DeltaTable({ deltas }: { deltas: Delta[] }) {
  return (
    <table className="w-full text-left text-base" data-testid="delta-table">
      <thead>
        <tr className="text-sm uppercase tracking-wide text-muted">
          <th className="py-1 font-semibold"></th>
          <th className="py-1 text-right font-semibold">Before</th>
          <th className="py-1 text-right font-semibold">After</th>
        </tr>
      </thead>
      <tbody>
        {deltas.map((dl) => {
          const dir = DIR[dl.direction];
          return (
            <tr key={dl.key} className="border-t border-line" data-key={dl.key}>
              <th scope="row" className="py-2 font-semibold">
                {dl.label}
              </th>
              <td className="py-2 text-right tabular-nums">{dl.before}</td>
              <td className={`py-2 text-right font-bold tabular-nums ${dir.cls}`}>
                {dl.after} {dir.icon && <span aria-hidden>{dir.icon}</span>}
                {dir.sr && <span className="sr-only"> ({dir.sr})</span>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function TagChanges({ resolved, still, fresh }: { resolved: string[]; still: string[]; fresh: string[] }) {
  if (!resolved.length && !still.length && !fresh.length) return null;
  const row = (title: string, tags: string[], cls: string) =>
    tags.length > 0 && (
      <div>
        <p className="text-sm font-bold uppercase tracking-wide text-muted">{title}</p>
        <div className="mt-1 flex flex-wrap gap-2">
          {tags.map((t) => (
            <span key={t} className={`rounded-full px-3 py-1 text-sm font-semibold ${cls}`}>
              {tagLabel(t)}
            </span>
          ))}
        </div>
      </div>
    );
  return (
    <div className="mt-4 flex flex-col gap-3" data-testid="tag-changes">
      {row("Fixed", resolved, "bg-good-soft text-good")}
      {row("Still there", still, "bg-warn-soft text-warn")}
      {row("New this time", fresh, "bg-bad-soft text-bad")}
    </div>
  );
}


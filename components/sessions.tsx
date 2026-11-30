"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError } from "@/client/api";
import { stopPlayback } from "@/client/player";

export function DeleteSessionButton({ sessionId, compact, onDeleted }: { sessionId: string; compact?: boolean; onDeleted?: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className={compact ? "" : "flex flex-col gap-2"}>
      <button
        type="button"
        data-testid="delete-session"
        disabled={busy}
        onClick={async () => {
          if (!confirm("Delete this session? Its audio, transcripts and feedback will be permanently removed.")) return;
          setBusy(true);
          stopPlayback();
          try {
            await api(`/api/sessions/${sessionId}`, { method: "DELETE" });
            if (onDeleted) onDeleted();
            else router.push("/progress");
          } catch (e) {
            setError(e instanceof ApiError ? e.message : "Couldn't delete.");
            setBusy(false);
          }
        }}
        className={
          compact
            ? "min-h-11 rounded-lg px-3 text-sm font-semibold text-bad underline disabled:opacity-40"
            : "min-h-12 rounded-xl border border-bad/40 bg-card text-base font-semibold text-bad disabled:opacity-40"
        }
      >
        {busy ? "Deleting…" : compact ? "Delete" : "Delete this session (audio and transcripts)"}
      </button>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
    </div>
  );
}

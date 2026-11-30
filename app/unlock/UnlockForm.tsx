"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { api, ApiError } from "@/client/api";

export default function UnlockForm() {
  const params = useSearchParams();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-8 flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api("/api/unlock", { method: "POST", json: { passcode: code } });
          const next = params.get("next");
          window.location.href = next && next.startsWith("/") ? next : "/";
        } catch (err) {
          setError(err instanceof ApiError ? err.message : "Something went wrong.");
          setBusy(false);
        }
      }}
    >
      <label htmlFor="code" className="text-base font-semibold">
        Demo passcode
      </label>
      <input
        id="code"
        type="password"
        autoComplete="current-password"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className="min-h-14 rounded-xl border border-line bg-card px-4 text-lg"
      />
      {error && (
        <p role="alert" className="text-base text-bad">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || !code} className="min-h-14 rounded-xl bg-brand text-lg font-semibold text-white disabled:opacity-40">
        {busy ? "Checking…" : "Continue"}
      </button>
    </form>
  );
}

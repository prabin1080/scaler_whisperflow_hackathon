import { Suspense } from "react";
import UnlockForm from "./UnlockForm";

export default function UnlockPage() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5">
      <h1 className="text-3xl font-bold text-brand">Rewind</h1>
      <p className="mt-2 text-lg text-muted">Practise interviews out loud. Stop failing the same round twice.</p>
      <Suspense>
        <UnlockForm />
      </Suspense>
    </div>
  );
}

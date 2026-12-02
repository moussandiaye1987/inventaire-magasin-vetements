"use client";
import { useActionState } from "react";
import type { ActionState } from "@/app/(app)/responsable/actions";

type Props = {
  action: (state: ActionState, data: FormData) => Promise<ActionState>;
  children: React.ReactNode;
  submitLabel: string;
  className?: string;
};

/** Formulaire relié à une action serveur, avec message de résultat. */
export default function ActionForm({ action, children, submitLabel, className = "card stack" }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className={className}>
      {children}
      {state?.error && <p className="alert error">{state.error}</p>}
      {state?.ok && <p className="alert ok">{state.ok}</p>}
      <div><button type="submit" disabled={pending}>{pending ? "…" : submitLabel}</button></div>
    </form>
  );
}

import { requireManager } from "@/lib/auth";
import ActionForm from "@/components/ActionForm";
import { createMember, setMemberActive } from "../actions";
import type { Profile } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const { supabase, profile: me } = await requireManager();
  const { data } = await supabase.from("profiles").select("id, store_id, full_name, email, role, active").order("full_name");
  const members = (data ?? []) as Profile[];
  return (
    <>
      <h1>Équipe</h1>
      <ul className="list card">
        {members.map((m) => (
          <li key={m.id} className="row">
            <span className="grow">
              <strong>{m.full_name}</strong> <span className="badge neutral">{m.role === "manager" ? "Responsable" : "Employé"}</span>{" "}
              {!m.active && <span className="badge danger">désactivé</span>}
              <br /><span className="small muted">{m.email}</span>
            </span>
            {m.id !== me.id && (
              <form action={setMemberActive}>
                <input type="hidden" name="id" value={m.id} />
                <input type="hidden" name="active" value={String(!m.active)} />
                <button type="submit" className={m.active ? "danger" : "secondary"}>{m.active ? "Désactiver" : "Réactiver"}</button>
              </form>
            )}
          </li>
        ))}
      </ul>
      <p className="small muted">Un compte désactivé perd immédiatement l&apos;accès aux données, même si sa session est encore ouverte sur un téléphone.</p>

      <h2>Ajouter un membre</h2>
      <ActionForm action={createMember} submitLabel="Créer le compte">
        <div className="grid2">
          <div><label htmlFor="m-name">Nom</label><input id="m-name" name="full_name" required /></div>
          <div><label htmlFor="m-email">Email</label><input id="m-email" name="email" type="email" required /></div>
          <div><label htmlFor="m-pass">Mot de passe provisoire</label><input id="m-pass" name="password" type="text" minLength={8} required autoComplete="off" /></div>
          <div>
            <label htmlFor="m-role">Rôle</label>
            <select id="m-role" name="role" defaultValue="employee">
              <option value="employee">Employé</option>
              <option value="manager">Responsable</option>
            </select>
          </div>
        </div>
      </ActionForm>
    </>
  );
}

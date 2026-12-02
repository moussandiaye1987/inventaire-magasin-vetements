import { requireManager } from "@/lib/auth";
import ActionForm from "@/components/ActionForm";
import { createZone, toggleZone, updateStore } from "../actions";

export const dynamic = "force-dynamic";

export default async function ZonesPage() {
  const { supabase, store } = await requireManager();
  const { data: zones } = await supabase.from("zones").select("id, name, active").order("name");
  return (
    <>
      <h1>Zones et magasin</h1>
      <h2>Zones de comptage</h2>
      <ul className="list card">
        {(zones ?? []).length === 0 && <li className="muted">Aucune zone. Créez par exemple « Rayon femme », « Réserve », « Vitrine ».</li>}
        {(zones ?? []).map((z) => (
          <li key={z.id} className="row">
            <span className="grow">{z.name} {!z.active && <span className="badge neutral">inactive</span>}</span>
            <form action={toggleZone}>
              <input type="hidden" name="id" value={z.id} />
              <input type="hidden" name="active" value={String(!z.active)} />
              <button className="secondary" type="submit">{z.active ? "Désactiver" : "Réactiver"}</button>
            </form>
          </li>
        ))}
      </ul>
      <ActionForm action={createZone} submitLabel="Ajouter la zone">
        <div>
          <label htmlFor="zone-name">Nouvelle zone</label>
          <input id="zone-name" name="name" required placeholder="ex. Réserve" />
        </div>
      </ActionForm>

      <h2>Magasin</h2>
      <ActionForm action={updateStore} submitLabel="Enregistrer">
        <div className="grid2">
          <div>
            <label htmlFor="store-name">Nom du magasin</label>
            <input id="store-name" name="name" defaultValue={store.name} required />
          </div>
          <div>
            <label htmlFor="store-currency">Devise (code à 3 lettres)</label>
            <input id="store-currency" name="currency" defaultValue={store.currency} maxLength={3} required placeholder="EUR, XOF, MAD…" />
          </div>
        </div>
      </ActionForm>
    </>
  );
}

import Link from "next/link";
import { requireManager } from "@/lib/auth";
import ActionForm from "@/components/ActionForm";
import { dateTime } from "@/lib/format";
import { variantLabel, type CatalogVariant } from "@/lib/types";
import { addZoneToSession, openSession, reopenZone, validateInventory } from "../actions";

export const dynamic = "force-dynamic";

type SZ = {
  id: string; zone_id: string; status: "open" | "submitted"; submitted_at: string | null; recount_requested: boolean;
  zones: { name: string } | null; submitter: { full_name: string } | null;
};

export default async function InventoriesPage() {
  const { supabase } = await requireManager();
  const { data: sessions } = await supabase
    .from("inventory_sessions").select("id, name, status, is_initial, opened_at, validated_at, validation_summary")
    .order("opened_at", { ascending: false });
  const open = (sessions ?? []).find((s) => s.status === "open");
  const validated = (sessions ?? []).filter((s) => s.status === "validated");
  const { data: zones } = await supabase.from("zones").select("id, name, active").order("name");

  return (
    <>
      <h1>Inventaires</h1>
      {validated.map((s) => (
        <div key={s.id} className="card">
          <div className="row">
            <strong className="grow">{s.name}</strong>
            <span className="badge">Validé le {dateTime(s.validated_at)}</span>
          </div>
          <p>{s.validation_summary?.pieces ?? 0} pièces sur {s.validation_summary?.variants ?? 0} variantes. Les comptages sont figés ; toute correction passe par la fiche article avec un motif.</p>
          <div className="row">
            <Link className="button" href="/stock">Voir le stock</Link>
            <a className="button secondary" href="/api/export/stock">Exporter en CSV</a>
          </div>
        </div>
      ))}

      {!open && validated.length === 0 && (
        <ActionForm action={openSession} submitLabel="Ouvrir l'inventaire">
          <h2 style={{ marginTop: 0 }}>Ouvrir l&apos;inventaire initial</h2>
          <div>
            <label htmlFor="s-name">Nom</label>
            <input id="s-name" name="name" defaultValue="Inventaire initial" />
          </div>
          <fieldset style={{ border: 0, padding: 0 }}>
            <legend className="small"><strong>Zones à compter</strong> (aucune cochée = toutes les zones actives)</legend>
            {(zones ?? []).filter((z) => z.active).map((z) => (
              <label key={z.id} className="row" style={{ fontWeight: 400 }}>
                <input type="checkbox" name="zone" value={z.id} style={{ width: "auto", minHeight: 0 }} /> {z.name}
              </label>
            ))}
            {(zones ?? []).length === 0 && <p className="alert warn">Créez d&apos;abord vos zones dans <Link href="/responsable/zones">Zones</Link>.</p>}
          </fieldset>
        </ActionForm>
      )}

      {open && <OpenSession sessionId={open.id} name={open.name} openedAt={open.opened_at} allZones={zones ?? []} />}
    </>
  );
}

async function OpenSession({ sessionId, name, openedAt, allZones }: {
  sessionId: string; name: string; openedAt: string; allZones: { id: string; name: string; active: boolean }[];
}) {
  const { supabase } = await requireManager();
  const { data: szData } = await supabase
    .from("session_zones")
    .select("id, zone_id, status, submitted_at, recount_requested, zones(name), submitter:submitted_by(full_name)")
    .eq("session_id", sessionId)
    .returns<SZ[]>();
  const sz = (szData ?? []).sort((a, b) => (a.zones?.name ?? "").localeCompare(b.zones?.name ?? "", "fr"));
  const { data: counts } = await supabase.from("counts").select("session_zone_id, variant_id, quantity").eq("session_id", sessionId);
  const variantIds = [...new Set((counts ?? []).map((c) => c.variant_id))];
  const catalog: CatalogVariant[] = [];
  for (let i = 0; i < variantIds.length; i += 200) {
    const { data } = await supabase.from("variant_catalog").select("*").in("variant_id", variantIds.slice(i, i + 200));
    catalog.push(...((data ?? []) as CatalogVariant[]));
  }
  catalog.sort((a, b) => a.model_name.localeCompare(b.model_name, "fr") || (a.color ?? "").localeCompare(b.color ?? "") || a.size.localeCompare(b.size));
  const cell = new Map((counts ?? []).map((c) => [`${c.variant_id}:${c.session_zone_id}`, c.quantity]));
  const perZone = new Map<string, { items: number; pieces: number }>();
  (counts ?? []).forEach((c) => {
    const z = perZone.get(c.session_zone_id) ?? { items: 0, pieces: 0 };
    perZone.set(c.session_zone_id, { items: z.items + 1, pieces: z.pieces + c.quantity });
  });
  const pending = sz.filter((z) => z.status !== "submitted").length;
  const grand = (counts ?? []).reduce((s, c) => s + c.quantity, 0);
  const missingZones = allZones.filter((z) => z.active && !sz.some((s) => s.zone_id === z.id));

  return (
    <>
      <div className="card">
        <div className="row">
          <strong className="grow">{name}</strong>
          <span className="badge warn">En cours depuis le {dateTime(openedAt)}</span>
        </div>
        <p className="muted small">{variantIds.length} variante(s) comptée(s), {grand} pièce(s) au total.</p>
      </div>

      <h2>Zones</h2>
      <ul className="list card">
        {sz.map((z) => (
          <li key={z.id}>
            <div className="row">
              <span className="grow">
                <strong>{z.zones?.name}</strong>{" "}
                {z.status === "submitted"
                  ? <span className="badge">Soumise</span>
                  : <span className="badge warn">{z.recount_requested ? "Recomptage en cours" : "En cours"}</span>}
                <br />
                <span className="small muted">
                  {perZone.get(z.id)?.items ?? 0} article(s), {perZone.get(z.id)?.pieces ?? 0} pièce(s)
                  {z.status === "submitted" && ` · soumise par ${z.submitter?.full_name ?? "?"} le ${dateTime(z.submitted_at)}`}
                </span>
              </span>
            </div>
            {z.status === "submitted" && (
              <form action={reopenZone} className="row" style={{ marginTop: 6 }}>
                <input type="hidden" name="id" value={z.id} />
                <input name="note" className="grow" style={{ width: "auto" }} placeholder="Motif du recomptage (facultatif)" aria-label="Motif du recomptage" />
                <button className="secondary" type="submit">Demander un recomptage</button>
              </form>
            )}
          </li>
        ))}
      </ul>
      {missingZones.length > 0 && (
        <form action={addZoneToSession} className="row card">
          <input type="hidden" name="session_id" value={sessionId} />
          <select name="zone_id" className="grow" style={{ width: "auto" }} aria-label="Zone à ajouter">
            {missingZones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
          </select>
          <button className="secondary" type="submit">Ajouter cette zone</button>
        </form>
      )}

      <h2>Comparaison des zones</h2>
      <p className="small muted">« — » = pas compté dans cette zone ; « 0 » = compté, aucune pièce.</p>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Article</th>
              {sz.map((z) => <th key={z.id} className="num">{z.zones?.name}</th>)}
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {catalog.map((v) => {
              const vals = sz.map((z) => cell.get(`${v.variant_id}:${z.id}`));
              const total = vals.reduce<number>((s, x) => s + (x ?? 0), 0);
              return (
                <tr key={v.variant_id}>
                  <td>{v.model_name}<div className="small muted">{variantLabel(v)} · {v.internal_ref}</div></td>
                  {vals.map((x, i) => <td key={sz[i].id} className="num">{x === undefined ? <span className="muted">—</span> : x}</td>)}
                  <td className="num"><strong>{total}</strong></td>
                </tr>
              );
            })}
            {catalog.length === 0 && <tr><td colSpan={sz.length + 2} className="muted">Aucun comptage pour l&apos;instant.</td></tr>}
          </tbody>
        </table>
      </div>

      <h2>Validation</h2>
      {pending > 0 ? (
        <p className="alert warn">{pending} zone(s) pas encore soumise(s). La validation sera possible quand toutes les zones seront soumises.</p>
      ) : (
        <ActionForm action={validateInventory} submitLabel="Valider l'inventaire et créer le stock initial">
          <input type="hidden" name="session_id" value={sessionId} />
          <p>La validation fige tous les comptages et crée le stock initial ({grand} pièces). Elle ne peut pas être annulée ; les écarts découverts ensuite se corrigent article par article avec un motif.</p>
        </ActionForm>
      )}
    </>
  );
}

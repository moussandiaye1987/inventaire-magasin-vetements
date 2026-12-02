import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { money } from "@/lib/format";
import { variantLabel, type StockRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function StockPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const { supabase, profile, store } = await requireMember();
  const manager = profile.role === "manager";

  const { data: initial } = await supabase
    .from("inventory_sessions").select("id, validated_at").eq("is_initial", true).eq("status", "validated").maybeSingle();

  let query = supabase.from("stock_view").select("*").order("model_name").order("color").order("size").limit(500);
  const term = q.trim().replace(/[%,()]/g, " ");
  if (term) query = query.or(`model_name.ilike.%${term}%,garment_type.ilike.%${term}%,internal_ref.ilike.%${term}%,brand.ilike.%${term}%`);
  const { data } = await query;
  const rows = (data ?? []) as StockRow[];

  // Coûts : lisibles uniquement par le responsable (RLS). Pour un employé, cette requête ne renvoie rien.
  const costs = new Map<string, number>();
  if (manager && rows.length) {
    const { data: c } = await supabase.from("variant_costs").select("variant_id, purchase_cost").in("variant_id", rows.map((r) => r.variant_id));
    (c ?? []).forEach((x) => costs.set(x.variant_id, Number(x.purchase_cost)));
  }
  const pieces = rows.reduce((s, r) => s + r.quantity, 0);
  const value = rows.reduce((s, r) => s + r.quantity * (costs.get(r.variant_id) ?? 0), 0);

  return (
    <>
      <div className="row">
        <h1 className="grow">Stock</h1>
        {manager && initial && <a className="button secondary" href="/api/export/stock">Exporter en CSV</a>}
      </div>
      {!initial && <p className="alert warn">Le stock initial n&apos;est pas encore validé : les quantités ci-dessous sont à 0 jusqu&apos;à la validation de l&apos;inventaire.</p>}
      <form className="row card">
        <input name="q" defaultValue={q} className="grow" style={{ width: "auto" }} placeholder="Rechercher un modèle, une référence…" aria-label="Rechercher" />
        <button type="submit">Filtrer</button>
      </form>
      <p className="muted small">
        {rows.length} variante(s) · {pieces} pièce(s)
        {manager && costs.size > 0 && <> · valeur d&apos;achat {money(value, store.currency)}</>}
      </p>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Article</th><th>Variante</th><th>Réf.</th>
              <th className="num">Stock</th><th className="num">Prix</th>
              {manager && <th className="num">Coût</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.variant_id}>
                <td>{manager ? <Link href={`/responsable/articles/${r.variant_id}`}>{r.model_name}</Link> : r.model_name}<div className="small muted">{r.garment_type}</div></td>
                <td>{variantLabel(r)}</td>
                <td className="small">{r.internal_ref}</td>
                <td className="num"><strong>{r.quantity}</strong></td>
                <td className="num">{money(r.sale_price, store.currency)}</td>
                {manager && <td className="num">{costs.has(r.variant_id) ? money(costs.get(r.variant_id), store.currency) : "—"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

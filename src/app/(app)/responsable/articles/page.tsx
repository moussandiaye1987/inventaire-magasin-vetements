import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { money } from "@/lib/format";
import { variantLabel, type CatalogVariant } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function ArticlesPage({ searchParams }: { searchParams: Promise<{ q?: string; manque?: string }> }) {
  const { q = "", manque } = await searchParams;
  const { supabase, store } = await requireManager();
  let query = supabase.from("variant_catalog").select("*").order("model_name").order("color").order("size").limit(500);
  const term = q.trim().replace(/[%,()]/g, " ");
  if (term) query = query.or(`model_name.ilike.%${term}%,garment_type.ilike.%${term}%,internal_ref.ilike.%${term}%,brand.ilike.%${term}%`);
  if (manque === "prix") query = query.is("sale_price", null);
  const { data } = await query;
  const rows = (data ?? []) as CatalogVariant[];
  const { data: costs } = rows.length
    ? await supabase.from("variant_costs").select("variant_id").in("variant_id", rows.map((r) => r.variant_id))
    : { data: [] };
  const withCost = new Set((costs ?? []).map((c) => c.variant_id));

  return (
    <>
      <h1>Articles</h1>
      <form className="row card">
        <input name="q" defaultValue={q} className="grow" style={{ width: "auto" }} placeholder="Rechercher…" aria-label="Rechercher" />
        <label className="row" style={{ fontWeight: 400, margin: 0 }}>
          <input type="checkbox" name="manque" value="prix" defaultChecked={manque === "prix"} style={{ width: "auto", minHeight: 0 }} /> sans prix
        </label>
        <button type="submit">Filtrer</button>
      </form>
      <div className="card table-wrap">
        <table>
          <thead><tr><th></th><th>Article</th><th>Variante</th><th>Réf.</th><th className="num">Prix</th><th>Coût</th></tr></thead>
          <tbody>
            {rows.map((v) => (
              <tr key={v.variant_id}>
                <td>{v.photo_url ? <img src={v.photo_url} alt="" className="thumb" /> : <span className="thumb" style={{ display: "inline-block" }} />}</td>
                <td><Link href={`/responsable/articles/${v.variant_id}`}>{v.model_name}</Link><div className="small muted">{v.garment_type}{v.brand ? ` · ${v.brand}` : ""}</div></td>
                <td>{variantLabel(v)}</td>
                <td className="small">{v.internal_ref}</td>
                <td className="num">{money(v.sale_price, store.currency)}</td>
                <td>{withCost.has(v.variant_id) ? "✓" : <span className="badge warn">à saisir</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

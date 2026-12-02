import Link from "next/link";
import { notFound } from "next/navigation";
import { requireManager } from "@/lib/auth";
import ActionForm from "@/components/ActionForm";
import { dateTime } from "@/lib/format";
import { variantLabel, type CatalogVariant } from "@/lib/types";
import { addBarcode, correctStock, removeBarcode, updateProduct, updateVariant } from "../../actions";

export const dynamic = "force-dynamic";

const MOVEMENT_LABELS: Record<string, string> = {
  initial: "Stock initial", correction: "Correction", receipt: "Arrivage", sale: "Vente", sale_cancel: "Annulation", return: "Retour",
};

export default async function ArticlePage({ params }: { params: Promise<{ variantId: string }> }) {
  const { variantId } = await params;
  const { supabase, store } = await requireManager();
  const { data: v } = await supabase.from("variant_catalog").select("*").eq("variant_id", variantId).maybeSingle<CatalogVariant>();
  if (!v) notFound();
  const [{ data: cost }, { data: barcodes }, { data: balance }, { data: movements }, { data: initial }] = await Promise.all([
    supabase.from("variant_costs").select("purchase_cost").eq("variant_id", variantId).maybeSingle(),
    supabase.from("barcodes").select("id, code").eq("variant_id", variantId).order("code"),
    supabase.from("stock_balances").select("quantity, reserved").eq("variant_id", variantId).maybeSingle(),
    supabase.from("stock_movements").select("id, type, quantity_delta, balance_after, reason, created_at, profiles:created_by(full_name)")
      .eq("variant_id", variantId).order("created_at", { ascending: false }).limit(50)
      .returns<{ id: number; type: string; quantity_delta: number; balance_after: number; reason: string | null; created_at: string; profiles: { full_name: string } | null }[]>(),
    supabase.from("inventory_sessions").select("id").eq("is_initial", true).eq("status", "validated").maybeSingle(),
  ]);

  return (
    <>
      <p className="small"><Link href="/responsable/articles">← Articles</Link></p>
      <div className="row">
        {v.photo_url && <img src={v.photo_url} alt="" className="thumb" style={{ width: 88, height: 88 }} />}
        <div className="grow">
          <h1 style={{ marginBottom: 0 }}>{v.model_name}</h1>
          <div>{v.garment_type} · <strong>{variantLabel(v)}</strong></div>
          <div className="small muted">Référence interne {v.internal_ref}</div>
        </div>
        {initial && <div className="card" style={{ margin: 0 }}><div className="small muted">Stock</div><strong style={{ fontSize: "1.6rem" }}>{balance?.quantity ?? 0}</strong></div>}
      </div>

      <h2>Prix, coût, photo</h2>
      <ActionForm action={updateVariant} submitLabel="Enregistrer la fiche">
        <input type="hidden" name="variant_id" value={v.variant_id} />
        <div className="grid2">
          <div><label htmlFor="sp">Prix de vente ({store.currency})</label><input id="sp" name="sale_price" inputMode="decimal" defaultValue={v.sale_price ?? ""} /></div>
          <div><label htmlFor="pc">Coût d&apos;achat par pièce ({store.currency})</label><input id="pc" name="purchase_cost" inputMode="decimal" defaultValue={cost?.purchase_cost ?? ""} /><span className="small muted">Visible uniquement par le responsable.</span></div>
          <div><label htmlFor="w">Poids unitaire en grammes (facultatif)</label><input id="w" name="unit_weight_g" inputMode="numeric" defaultValue={v.unit_weight_g ?? ""} /></div>
          <div><label htmlFor="ph">Photo</label><input id="ph" name="photo" type="file" accept="image/*" capture="environment" /></div>
        </div>
      </ActionForm>

      <h2>Modèle</h2>
      <ActionForm action={updateProduct} submitLabel="Enregistrer le modèle">
        <input type="hidden" name="product_id" value={v.product_id} />
        <div className="grid2">
          <div><label htmlFor="gt">Type de vêtement</label><input id="gt" name="garment_type" defaultValue={v.garment_type} required /></div>
          <div><label htmlFor="mn">Modèle</label><input id="mn" name="model_name" defaultValue={v.model_name} required /></div>
          <div><label htmlFor="br">Marque</label><input id="br" name="brand" defaultValue={v.brand ?? ""} /></div>
        </div>
        <p className="small muted">Ces informations s&apos;appliquent à toutes les tailles et couleurs du modèle.</p>
      </ActionForm>

      <h2>Codes-barres</h2>
      <div className="card">
        <ul className="list">
          {(barcodes ?? []).map((b) => (
            <li key={b.id} className="row">
              <code className="grow">{b.code}</code>
              <form action={removeBarcode}>
                <input type="hidden" name="id" value={b.id} /><input type="hidden" name="variant_id" value={v.variant_id} />
                <button className="secondary" type="submit">Retirer</button>
              </form>
            </li>
          ))}
          {(barcodes ?? []).length === 0 && <li className="muted">Sans étiquette : retrouvable par sa référence interne {v.internal_ref}.</li>}
        </ul>
        <form action={addBarcode} className="row" style={{ marginTop: 8 }}>
          <input type="hidden" name="variant_id" value={v.variant_id} />
          <input name="code" className="grow" style={{ width: "auto" }} placeholder="Ajouter un code" aria-label="Nouveau code-barres" />
          <button className="secondary" type="submit">Ajouter</button>
        </form>
      </div>

      {initial && (
        <>
          <h2>Corriger le stock</h2>
          <ActionForm action={correctStock} submitLabel="Corriger">
            <input type="hidden" name="variant_id" value={v.variant_id} />
            <div className="grid2">
              <div><label htmlFor="nq">Nouvelle quantité</label><input id="nq" name="quantity" inputMode="numeric" required defaultValue={balance?.quantity ?? 0} /></div>
              <div><label htmlFor="rs">Motif (obligatoire)</label><input id="rs" name="reason" required placeholder="ex. recomptage, pièce abîmée" /></div>
            </div>
          </ActionForm>
          <h2>Historique du stock</h2>
          <div className="card table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Type</th><th className="num">Mouvement</th><th className="num">Solde</th><th>Auteur</th><th>Motif</th></tr></thead>
              <tbody>
                {(movements ?? []).map((m) => (
                  <tr key={m.id}>
                    <td className="small">{dateTime(m.created_at)}</td>
                    <td>{MOVEMENT_LABELS[m.type] ?? m.type}</td>
                    <td className="num">{m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}</td>
                    <td className="num">{m.balance_after}</td>
                    <td>{m.profiles?.full_name}</td>
                    <td className="small">{m.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

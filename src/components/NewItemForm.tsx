"use client";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { CatalogVariant } from "@/lib/types";

const GARMENT_TYPES = ["T-shirt", "Chemise", "Pull", "Veste", "Manteau", "Pantalon", "Jean", "Jupe", "Robe", "Short", "Chaussures", "Accessoire", "Sac", "Sous-vêtement"];
const SIZES = ["Taille unique", "Sans taille", "XS", "S", "M", "L", "XL", "XXL", "34", "36", "38", "40", "42", "44", "46"];

type Props = {
  /** Modèle existant auquel ajouter une variante ; sinon un nouveau modèle est créé. */
  product?: { id: string; garment_type: string; model_name: string; brand: string | null } | null;
  barcode?: string | null;
  onCreated: (variant: CatalogVariant) => void;
  onCancel: () => void;
};

export default function NewItemForm({ product, barcode, onCreated, onCancel }: Props) {
  const [garmentType, setGarmentType] = useState(product?.garment_type ?? "");
  const [model, setModel] = useState(product?.model_name ?? "");
  const [brand, setBrand] = useState(product?.brand ?? "");
  const [color, setColor] = useState("");
  const [size, setSize] = useState("");
  const [code, setCode] = useState(barcode ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const supabase = createClient();
    let productId = product?.id;
    if (!productId) {
      const { data, error } = await supabase.rpc("create_product", { p_garment_type: garmentType, p_model_name: model, p_brand: brand || null });
      if (error) { setBusy(false); return setError(error.message); }
      productId = (data as { id: string }).id;
    }
    const { data: variant, error } = await supabase.rpc("create_variant", {
      p_product_id: productId, p_color: color || null, p_size: size, p_barcode: code || null,
    });
    if (error) { setBusy(false); return setError(error.message); }
    const { data: row, error: e2 } = await supabase.from("variant_catalog").select("*").eq("variant_id", (variant as { id: string }).id).single();
    setBusy(false);
    if (e2 || !row) return setError("Article créé, mais impossible de le recharger. Recherchez-le.");
    onCreated(row as CatalogVariant);
  }

  return (
    <form className="card stack" onSubmit={submit}>
      <h2 style={{ marginTop: 0 }}>{product ? `Nouvelle variante de « ${product.model_name} »` : "Nouvel article"}</h2>
      {!product && (
        <div className="grid2">
          <div>
            <label htmlFor="ni-type">Type de vêtement</label>
            <input id="ni-type" list="ni-types" required value={garmentType} onChange={(e) => setGarmentType(e.target.value)} />
            <datalist id="ni-types">{GARMENT_TYPES.map((t) => <option key={t} value={t} />)}</datalist>
          </div>
          <div>
            <label htmlFor="ni-model">Modèle</label>
            <input id="ni-model" required value={model} onChange={(e) => setModel(e.target.value)} placeholder="ex. Jean slim Léa" />
          </div>
          <div>
            <label htmlFor="ni-brand">Marque (facultatif)</label>
            <input id="ni-brand" value={brand} onChange={(e) => setBrand(e.target.value)} />
          </div>
        </div>
      )}
      <div className="grid2">
        <div>
          <label htmlFor="ni-color">Couleur (si applicable)</label>
          <input id="ni-color" value={color} onChange={(e) => setColor(e.target.value)} />
        </div>
        <div>
          <label htmlFor="ni-size">Taille</label>
          <input id="ni-size" list="ni-sizes" required value={size} onChange={(e) => setSize(e.target.value)} placeholder="M, 38, Taille unique, Sans taille…" />
          <datalist id="ni-sizes">{SIZES.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        <div>
          <label htmlFor="ni-code">Code-barres fournisseur (facultatif)</label>
          <input id="ni-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" />
        </div>
      </div>
      <p className="small muted">Une référence interne unique est créée automatiquement, même sans étiquette.</p>
      {error && <p className="alert error">{error}</p>}
      <div className="row">
        <button type="submit" disabled={busy}>{busy ? "Création…" : "Créer et compter"}</button>
        <button type="button" className="secondary" onClick={onCancel}>Annuler</button>
      </div>
    </form>
  );
}

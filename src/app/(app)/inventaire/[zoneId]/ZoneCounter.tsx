"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import BarcodeScanner from "@/components/BarcodeScanner";
import NewItemForm from "@/components/NewItemForm";
import { time } from "@/lib/format";
import { variantLabel, type CatalogVariant, type SaveCountResult } from "@/lib/types";

export type ZoneCount = {
  variant: CatalogVariant;
  quantity: number;
  version: number;
  updatedAt: string;
  updatedBy: string | null;
};

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: string | null }
  | { kind: "error"; message: string }
  | { kind: "conflict"; quantity: number | null; by: string | null; at: string | null };

type Props = { sessionZoneId: string; editable: boolean; initialCounts: ZoneCount[] };

export default function ZoneCounter({ sessionZoneId, editable, initialCounts }: Props) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const qtyRef = useRef<HTMLInputElement>(null);

  const [counts, setCounts] = useState<Map<string, ZoneCount>>(() => new Map(initialCounts.map((c) => [c.variant.variant_id, c])));
  const [scanning, setScanning] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CatalogVariant[] | null>(null);
  const [resultsNote, setResultsNote] = useState<string | null>(null);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [creating, setCreating] = useState<null | { product: CatalogVariant | null }>(null);

  const [selected, setSelected] = useState<CatalogVariant | null>(null);
  const [expectedVersion, setExpectedVersion] = useState(0);
  const [savedQty, setSavedQty] = useState<number | null>(null);
  const [qty, setQty] = useState("");
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [linkMsg, setLinkMsg] = useState<string | null>(null);

  async function runSearch(q: string, fromScan: boolean) {
    const term = q.trim();
    if (!term) return;
    setSearching(true);
    setResultsNote(null);
    setLinkMsg(null);
    const { data, error } = await supabase.rpc("search_variants", { p_query: term });
    setSearching(false);
    if (error) { setResults([]); setResultsNote("Recherche impossible : vérifiez la connexion."); return; }
    const rows = (data ?? []) as CatalogVariant[];
    const exact = rows.filter((r) => r.barcodes.includes(term) || r.internal_ref.toUpperCase() === term.toUpperCase());
    if (exact.length === 1) {
      setResults(null);
      setUnknownCode(null);
      void selectVariant(exact[0]);
      return;
    }
    if (exact.length > 1) {
      setUnknownCode(null);
      setResults(exact);
      setResultsNote("Ce code correspond à plusieurs variantes : choisissez la bonne.");
      return;
    }
    const looksLikeCode = fromScan || /^[0-9A-Za-z-]{6,}$/.test(term) && /\d/.test(term);
    setUnknownCode(looksLikeCode ? term : null);
    setResults(looksLikeCode ? [] : rows);
    setResultsNote(
      looksLikeCode
        ? "Code inconnu. Recherchez l'article par son nom pour lui associer ce code, ou créez-le."
        : rows.length ? null : "Aucun article trouvé. Vous pouvez le créer.",
    );
  }

  async function selectVariant(v: CatalogVariant) {
    setSelected(v);
    setSave({ kind: "idle" });
    setResults(null);
    setResultsNote(null);
    setCreating(null);
    // Relit la valeur enregistrée pour partir de la version la plus récente.
    const { data } = await supabase
      .from("counts").select("quantity, version, updated_at, profiles:updated_by(full_name)")
      .eq("session_zone_id", sessionZoneId).eq("variant_id", v.variant_id)
      .maybeSingle<{ quantity: number; version: number; updated_at: string; profiles: { full_name: string } | null }>();
    setExpectedVersion(data?.version ?? 0);
    setSavedQty(data?.quantity ?? null);
    setQty(data ? String(data.quantity) : "");
    if (data) {
      setCounts((m) => new Map(m).set(v.variant_id, {
        variant: v, quantity: data.quantity, version: data.version, updatedAt: data.updated_at, updatedBy: data.profiles?.full_name ?? null,
      }));
    }
    setTimeout(() => qtyRef.current?.focus(), 50);
  }

  async function linkCode(v: CatalogVariant) {
    if (!unknownCode) return;
    const { error } = await supabase.rpc("add_barcode", { p_variant_id: v.variant_id, p_code: unknownCode });
    if (error) return setLinkMsg(error.message);
    setLinkMsg(`Code ${unknownCode} associé à ${v.model_name} (${variantLabel(v)}).`);
    const updated = { ...v, barcodes: [...v.barcodes, unknownCode] };
    setUnknownCode(null);
    void selectVariant(updated);
  }

  async function saveCount(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    if (!/^\d+$/.test(qty.trim())) {
      setSave({ kind: "error", message: "Saisissez un nombre entier, 0 ou plus." });
      return;
    }
    const quantity = parseInt(qty.trim(), 10);
    setSave({ kind: "saving" });
    const { data, error } = await supabase.rpc("save_count", {
      p_session_zone_id: sessionZoneId, p_variant_id: selected.variant_id, p_quantity: quantity, p_expected_version: expectedVersion,
    });
    if (error) {
      setSave({ kind: "error", message: error.message.includes("fetch") ? "Pas de connexion : non enregistré. Réessayez." : error.message });
      return;
    }
    const r = data as SaveCountResult;
    if (r.version !== null && r.quantity !== null) {
      setCounts((m) => new Map(m).set(selected.variant_id, {
        variant: selected, quantity: r.quantity!, version: r.version!, updatedAt: r.updated_at ?? new Date().toISOString(), updatedBy: r.updated_by,
      }));
    }
    setExpectedVersion(r.version ?? 0);
    setSavedQty(r.quantity);
    if (r.status === "conflict") {
      setSave({ kind: "conflict", quantity: r.quantity, by: r.updated_by, at: r.updated_at });
    } else {
      setSave({ kind: "saved", at: r.updated_at });
    }
  }

  function nextItem() {
    setSelected(null);
    setQty("");
    setQuery("");
    setSave({ kind: "idle" });
  }

  async function submitZone() {
    setSubmitError(null);
    const { error } = await supabase.rpc("submit_zone", { p_session_zone_id: sessionZoneId });
    if (error) return setSubmitError(error.message);
    router.push("/inventaire");
    router.refresh();
  }

  const list = [...counts.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const totalPieces = list.reduce((s, c) => s + c.quantity, 0);

  return (
    <div className="stack">
      {editable && !selected && !creating && (
        <div className="card stack">
          {scanning ? (
            <BarcodeScanner onCode={(code) => { setQuery(code); setScanning(false); void runSearch(code, true); }} onClose={() => setScanning(false)} />
          ) : (
            <button type="button" onClick={() => setScanning(true)}>📷 Scanner un code-barres</button>
          )}
          <form className="row" onSubmit={(e) => { e.preventDefault(); void runSearch(query, false); }}>
            <input className="grow" style={{ width: "auto" }} value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="Nom, référence (VT-…) ou code" aria-label="Rechercher un article" enterKeyHint="search" />
            <button type="submit" disabled={searching}>{searching ? "…" : "Chercher"}</button>
          </form>
          {resultsNote && <p className={unknownCode ? "alert warn" : "muted"}>{resultsNote}</p>}
          {linkMsg && <p className="alert ok">{linkMsg}</p>}
          {unknownCode && (
            <form className="row" onSubmit={async (e) => {
              e.preventDefault();
              const term = new FormData(e.currentTarget).get("name")?.toString() ?? "";
              const { data } = await supabase.rpc("search_variants", { p_query: term });
              setResults((data ?? []) as CatalogVariant[]);
            }}>
              <input name="name" className="grow" style={{ width: "auto" }} placeholder="Nom du modèle" aria-label="Nom du modèle" />
              <button type="submit" className="secondary">Chercher par nom</button>
            </form>
          )}
          {results && results.length > 0 && (
            <ul className="list">
              {results.map((v) => (
                <li key={v.variant_id} className="row">
                  <button type="button" className="list-button grow" onClick={() => (unknownCode ? linkCode(v) : selectVariant(v))}>
                    <span>
                      <strong>{v.model_name}</strong> — {variantLabel(v)}
                      <br /><span className="small muted">{v.garment_type} · {v.internal_ref}{counts.has(v.variant_id) ? ` · déjà compté : ${counts.get(v.variant_id)!.quantity}` : ""}</span>
                      {unknownCode && <><br /><span className="small">Associer le code {unknownCode} et compter</span></>}
                    </span>
                  </button>
                  <button type="button" className="secondary small" title="Ajouter une autre taille ou couleur à ce modèle" onClick={() => setCreating({ product: v })}>+ variante</button>
                </li>
              ))}
            </ul>
          )}
          {(results || unknownCode) && (
            <button type="button" className="secondary" onClick={() => setCreating({ product: null })}>+ Créer un nouvel article</button>
          )}
        </div>
      )}

      {creating && (
        <NewItemForm
          product={creating.product ? { id: creating.product.product_id, garment_type: creating.product.garment_type, model_name: creating.product.model_name, brand: creating.product.brand } : null}
          barcode={unknownCode}
          onCreated={(v) => { setUnknownCode(null); void selectVariant(v); }}
          onCancel={() => setCreating(null)}
        />
      )}

      {selected && (
        <form className="card stack" onSubmit={saveCount}>
          <div>
            <strong style={{ fontSize: "1.1rem" }}>{selected.model_name}</strong>
            <div>{selected.garment_type} · <strong>{variantLabel(selected)}</strong></div>
            <div className="small muted">Réf. {selected.internal_ref}{selected.barcodes.length ? ` · code ${selected.barcodes.join(", ")}` : " · sans étiquette"}</div>
          </div>
          <div>
            <label htmlFor="qty">Quantité totale dans cette zone</label>
            <input id="qty" ref={qtyRef} className="qty-input" inputMode="numeric" pattern="[0-9]*" autoComplete="off"
              value={qty} onChange={(e) => { setQty(e.target.value); if (save.kind === "saved") setSave({ kind: "idle" }); }} />
            <p className="small muted">
              {savedQty === null ? "Pas encore compté dans cette zone." : `Valeur enregistrée : ${savedQty}. Une nouvelle saisie remplace ce total.`}
            </p>
          </div>
          {save.kind === "saving" && <p className="muted">Enregistrement…</p>}
          {save.kind === "saved" && <p className="alert ok">✓ Enregistré à {time(save.at)}</p>}
          {save.kind === "error" && <p className="alert error">{save.message}</p>}
          {save.kind === "conflict" && (
            <p className="alert warn">
              Quelqu&apos;un a modifié ce comptage entre-temps : <strong>{save.quantity}</strong> enregistré par {save.by ?? "un collègue"} à {time(save.at)}.
              Vérifiez, puis enregistrez à nouveau pour remplacer cette valeur.
            </p>
          )}
          {editable && (
            <div className="row">
              <button type="submit" disabled={save.kind === "saving"}>Enregistrer</button>
              <button type="button" className="secondary" onClick={nextItem}>Article suivant</button>
            </div>
          )}
        </form>
      )}

      <div className="card">
        <div className="row">
          <h2 className="grow" style={{ margin: 0 }}>Comptés dans cette zone</h2>
          <span className="muted small">{list.length} article(s) · {totalPieces} pièce(s)</span>
        </div>
        {list.length === 0 ? <p className="muted">Rien n&apos;est encore compté.</p> : (
          <ul className="list">
            {list.map((c) => (
              <li key={c.variant.variant_id}>
                <button type="button" className="list-button" disabled={!editable} onClick={() => selectVariant(c.variant)}>
                  <span className="grow">
                    {c.variant.model_name} — {variantLabel(c.variant)}
                    <br /><span className="small muted">{c.updatedBy ?? ""} · {time(c.updatedAt)}</span>
                  </span>
                  <strong style={{ fontSize: "1.2rem" }}>{c.quantity}</strong>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {editable && (
        <div className="card stack">
          {!confirmSubmit ? (
            <button type="button" className="secondary" onClick={() => setConfirmSubmit(true)}>Terminer et soumettre la zone</button>
          ) : (
            <>
              <p>Soumettre la zone ? Vous ne pourrez plus la modifier, sauf si le responsable la rouvre.</p>
              <div className="row">
                <button type="button" onClick={submitZone}>Oui, soumettre</button>
                <button type="button" className="secondary" onClick={() => setConfirmSubmit(false)}>Continuer à compter</button>
              </div>
            </>
          )}
          {submitError && <p className="alert error">{submitError}</p>}
        </div>
      )}
    </div>
  );
}

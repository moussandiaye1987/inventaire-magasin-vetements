import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { StockRow } from "@/lib/types";

export const dynamic = "force-dynamic";

function csvCell(v: unknown) {
  const s = v === null || v === undefined ? "" : String(v);
  // Neutralise les formules dans Excel et échappe les guillemets.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Export CSV du stock validé : réservé au responsable (vérifié ici et par la base). */
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non connecté" }, { status: 401 });
  const { data: isManager } = await supabase.rpc("is_manager");
  if (!isManager) return NextResponse.json({ error: "Accès réservé au responsable" }, { status: 403 });

  const { data: session } = await supabase
    .from("inventory_sessions").select("id").eq("is_initial", true).eq("status", "validated").maybeSingle();
  if (!session) return NextResponse.json({ error: "Stock initial non validé" }, { status: 409 });

  const rows: StockRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("stock_view").select("*")
      .order("garment_type").order("model_name").order("color").order("size").range(from, from + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...((data ?? []) as StockRow[]));
    if (!data || data.length < 1000) break;
  }
  const costs = new Map<string, string>();
  for (let i = 0; i < rows.length; i += 200) {
    const { data } = await supabase.from("variant_costs").select("variant_id, purchase_cost").in("variant_id", rows.slice(i, i + 200).map((r) => r.variant_id));
    (data ?? []).forEach((c) => costs.set(c.variant_id, String(c.purchase_cost)));
  }

  const header = ["reference_interne", "type", "modele", "marque", "couleur", "taille", "codes_barres", "quantite", "prix_vente", "cout_achat", "poids_g"];
  const lines = rows.map((r) => [
    r.internal_ref, r.garment_type, r.model_name, r.brand, r.color, r.size, r.barcodes.join(" "),
    r.quantity, r.sale_price, costs.get(r.variant_id) ?? "", r.unit_weight_g,
  ].map(csvCell).join(";"));
  const body = "﻿" + [header.join(";"), ...lines].join("\r\n") + "\r\n";
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="stock-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

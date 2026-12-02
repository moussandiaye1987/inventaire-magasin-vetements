import Link from "next/link";
import { notFound } from "next/navigation";
import { requireMember } from "@/lib/auth";
import ZoneCounter, { type ZoneCount } from "./ZoneCounter";

export const dynamic = "force-dynamic";

export default async function ZonePage({ params }: { params: Promise<{ zoneId: string }> }) {
  const { zoneId } = await params;
  const { supabase } = await requireMember();
  const { data: sz } = await supabase
    .from("session_zones")
    .select("id, status, recount_requested, recount_note, zones(name), inventory_sessions(status, name)")
    .eq("id", zoneId)
    .maybeSingle<{
      id: string; status: "open" | "submitted"; recount_requested: boolean; recount_note: string | null;
      zones: { name: string } | null; inventory_sessions: { status: string; name: string } | null;
    }>();
  if (!sz) notFound();

  const { data: counts } = await supabase
    .from("counts")
    .select("variant_id, quantity, version, updated_at, profiles:updated_by(full_name)")
    .eq("session_zone_id", zoneId)
    .order("updated_at", { ascending: false })
    .returns<{ variant_id: string; quantity: number; version: number; updated_at: string; profiles: { full_name: string } | null }[]>();

  const ids = (counts ?? []).map((c) => c.variant_id);
  const { data: catalog } = ids.length
    ? await supabase.from("variant_catalog").select("*").in("variant_id", ids)
    : { data: [] };
  const byId = new Map((catalog ?? []).map((v) => [v.variant_id, v]));
  const initial: ZoneCount[] = (counts ?? []).flatMap((c) => {
    const variant = byId.get(c.variant_id);
    return variant
      ? [{ variant, quantity: c.quantity, version: c.version, updatedAt: c.updated_at, updatedBy: c.profiles?.full_name ?? null }]
      : [];
  });

  const editable = sz.status === "open" && sz.inventory_sessions?.status === "open";

  return (
    <>
      <p className="small"><Link href="/inventaire">← Zones</Link></p>
      <h1>Zone : {sz.zones?.name}</h1>
      {sz.recount_requested && (
        <p className="alert warn">Recomptage demandé par le responsable{sz.recount_note ? ` : ${sz.recount_note}` : "."}</p>
      )}
      {!editable && <p className="alert ok">Cette zone est soumise. Le responsable peut la rouvrir pour un recomptage.</p>}
      <ZoneCounter sessionZoneId={sz.id} editable={editable} initialCounts={initial} />
    </>
  );
}

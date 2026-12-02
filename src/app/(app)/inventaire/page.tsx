import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { dateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

type SessionZoneRow = {
  id: string;
  status: "open" | "submitted";
  submitted_at: string | null;
  recount_requested: boolean;
  recount_note: string | null;
  zones: { name: string } | null;
};

export default async function InventoryHome() {
  const { supabase, profile } = await requireMember();
  const { data: session } = await supabase
    .from("inventory_sessions").select("id, name, opened_at").eq("status", "open").maybeSingle();

  if (!session) {
    return (
      <>
        <h1>Comptage</h1>
        <div className="card">
          <p>Aucun inventaire n&apos;est ouvert pour le moment.</p>
          {profile.role === "manager" ? (
            <Link className="button" href="/responsable/inventaires">Ouvrir un inventaire</Link>
          ) : (
            <p className="muted">Le responsable doit ouvrir une session d&apos;inventaire.</p>
          )}
        </div>
      </>
    );
  }

  const { data: zones } = await supabase
    .from("session_zones")
    .select("id, status, submitted_at, recount_requested, recount_note, zones(name)")
    .eq("session_id", session.id)
    .returns<SessionZoneRow[]>();
  const { data: counts } = await supabase.from("counts").select("session_zone_id").eq("session_id", session.id);
  const countedBy = new Map<string, number>();
  (counts ?? []).forEach((c) => countedBy.set(c.session_zone_id, (countedBy.get(c.session_zone_id) ?? 0) + 1));
  const sorted = (zones ?? []).sort((a, b) => (a.zones?.name ?? "").localeCompare(b.zones?.name ?? "", "fr"));

  return (
    <>
      <h1>{session.name}</h1>
      <p className="muted">Ouvert le {dateTime(session.opened_at)}. Choisissez votre zone.</p>
      <ul className="list card">
        {sorted.map((z) => (
          <li key={z.id}>
            <div className="row">
              <div className="grow">
                <strong>{z.zones?.name}</strong>
                <div className="small muted">{countedBy.get(z.id) ?? 0} article(s) compté(s)</div>
                {z.recount_requested && (
                  <div className="small"><span className="badge warn">Recomptage demandé</span> {z.recount_note}</div>
                )}
              </div>
              {z.status === "open" ? (
                <Link className="button" href={`/inventaire/${z.id}`}>Compter</Link>
              ) : (
                <span className="badge neutral">Soumise {dateTime(z.submitted_at)}</span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

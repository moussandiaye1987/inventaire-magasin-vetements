import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Profile, Store } from "@/lib/types";

/** Utilisateur connecté et actif, avec son profil et son magasin. Redirige sinon. */
export async function requireMember() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/connexion");
  const { data: profile } = await supabase
    .from("profiles").select("id, store_id, full_name, email, role, active").eq("id", user.id).maybeSingle<Profile>();
  // Un compte désactivé ne lit plus son profil (RLS) : on le déconnecte.
  if (!profile || !profile.active) redirect("/deconnexion?motif=desactive");
  const { data: store } = await supabase.from("stores").select("id, name, currency").eq("id", profile.store_id).single<Store>();
  return { supabase, user, profile, store: store! };
}

export async function requireManager() {
  const ctx = await requireMember();
  if (ctx.profile.role !== "manager") redirect("/inventaire");
  return ctx;
}

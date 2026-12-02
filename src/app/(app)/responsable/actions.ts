"use server";
import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export type ActionState = { ok?: string; error?: string } | null;

const str = (f: FormData, k: string) => (f.get(k)?.toString() ?? "").trim();

// --- Magasin et zones -------------------------------------------------------

export async function updateStore(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase, store } = await requireManager();
  const currency = str(f, "currency").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return { error: "Devise invalide (3 lettres, ex. EUR, XOF, MAD)." };
  const { error } = await supabase.from("stores").update({ name: str(f, "name") || store.name, currency }).eq("id", store.id);
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: "Magasin mis à jour." };
}

export async function createZone(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase, store } = await requireManager();
  const name = str(f, "name");
  if (!name) return { error: "Nom de zone obligatoire." };
  const { error } = await supabase.from("zones").insert({ store_id: store.id, name });
  if (error) return { error: error.code === "23505" ? "Cette zone existe déjà." : error.message };
  revalidatePath("/responsable/zones");
  return { ok: `Zone « ${name} » créée.` };
}

export async function toggleZone(f: FormData) {
  const { supabase } = await requireManager();
  await supabase.from("zones").update({ active: str(f, "active") === "true" }).eq("id", str(f, "id"));
  revalidatePath("/responsable/zones");
}

// --- Équipe -----------------------------------------------------------------

export async function createMember(_: ActionState, f: FormData): Promise<ActionState> {
  const { store } = await requireManager();
  const email = str(f, "email").toLowerCase();
  const fullName = str(f, "full_name");
  const password = f.get("password")?.toString() ?? "";
  const role = str(f, "role") === "manager" ? "manager" : "employee";
  if (!email || !fullName) return { error: "Nom et email obligatoires." };
  if (password.length < 8) return { error: "Mot de passe provisoire : 8 caractères minimum." };

  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } });
  if (error || !data.user) return { error: error?.message.includes("already") ? "Un compte existe déjà avec cet email." : (error?.message ?? "Erreur") };
  const { error: e2 } = await admin.from("profiles").insert({ id: data.user.id, store_id: store.id, full_name: fullName, email, role });
  if (e2) {
    await admin.auth.admin.deleteUser(data.user.id);
    return { error: e2.message };
  }
  revalidatePath("/responsable/equipe");
  return { ok: `Compte créé pour ${fullName}. Transmettez-lui son email et son mot de passe provisoire.` };
}

export async function setMemberActive(f: FormData) {
  const { supabase } = await requireManager();
  const id = str(f, "id");
  const active = str(f, "active") === "true";
  // La base vérifie le magasin et le rôle ; puis le compte est bloqué côté authentification.
  const { error } = await supabase.rpc("set_member_status", { p_user_id: id, p_active: active });
  if (!error) {
    await createAdminClient().auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
  }
  revalidatePath("/responsable/equipe");
}

// --- Inventaire -------------------------------------------------------------

export async function openSession(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireManager();
  const zoneIds = f.getAll("zone").map(String);
  const { error } = await supabase.rpc("open_inventory_session", { p_name: str(f, "name"), p_zone_ids: zoneIds.length ? zoneIds : null });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: "Inventaire ouvert. Les employés peuvent choisir leur zone." };
}

export async function addZoneToSession(f: FormData) {
  const { supabase } = await requireManager();
  await supabase.rpc("add_zone_to_session", { p_session_id: str(f, "session_id"), p_zone_id: str(f, "zone_id") });
  revalidatePath("/responsable/inventaires");
}

export async function reopenZone(f: FormData) {
  const { supabase } = await requireManager();
  await supabase.rpc("reopen_zone", { p_session_zone_id: str(f, "id"), p_note: str(f, "note") || null });
  revalidatePath("/responsable/inventaires");
}

export async function validateInventory(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireManager();
  const { data, error } = await supabase.rpc("validate_inventory", { p_session_id: str(f, "session_id") });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  const s = data as { variants: number; pieces: number; already_validated: boolean };
  return { ok: s.already_validated ? "Inventaire déjà validé." : `Inventaire validé : ${s.pieces} pièces sur ${s.variants} variantes.` };
}

// --- Articles ---------------------------------------------------------------

function parseDecimal(v: string) {
  if (!v) return null;
  const n = Number(v.replace(",", ".").replace(/\s/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}

export async function updateVariant(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase, store } = await requireManager();
  const id = str(f, "variant_id");
  const salePrice = parseDecimal(str(f, "sale_price"));
  const cost = parseDecimal(str(f, "purchase_cost"));
  const weightRaw = str(f, "unit_weight_g");
  const weight = weightRaw ? parseInt(weightRaw, 10) : null;
  if (Number.isNaN(salePrice) || Number.isNaN(cost)) return { error: "Prix invalide." };
  if (weight !== null && (!Number.isInteger(weight) || weight <= 0)) return { error: "Poids invalide (grammes, entier positif)." };

  let photoUrl: string | undefined;
  const photo = f.get("photo");
  if (photo instanceof File && photo.size > 0) {
    if (!photo.type.startsWith("image/")) return { error: "La photo doit être une image." };
    if (photo.size > 5 * 1024 * 1024) return { error: "Photo trop lourde (5 Mo maximum)." };
    const ext = (photo.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    const path = `${store.id}/${id}-${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from("product-photos").upload(path, photo, { contentType: photo.type, upsert: true });
    if (error) return { error: `Photo : ${error.message}` };
    photoUrl = supabase.storage.from("product-photos").getPublicUrl(path).data.publicUrl;
  }

  const { error } = await supabase.from("variants").update({
    sale_price: salePrice, unit_weight_g: weight, updated_at: new Date().toISOString(), ...(photoUrl ? { photo_url: photoUrl } : {}),
  }).eq("id", id);
  if (error) return { error: error.message };

  if (cost === null) {
    await supabase.from("variant_costs").delete().eq("variant_id", id);
  } else {
    const { data: { user } } = await supabase.auth.getUser();
    const { error: e2 } = await supabase.from("variant_costs").upsert({
      variant_id: id, store_id: store.id, purchase_cost: cost, updated_by: user!.id, updated_at: new Date().toISOString(),
    });
    if (e2) return { error: e2.message };
  }
  revalidatePath(`/responsable/articles/${id}`);
  return { ok: "Fiche enregistrée." };
}

export async function updateProduct(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireManager();
  const { error } = await supabase.from("products").update({
    garment_type: str(f, "garment_type"), model_name: str(f, "model_name"), brand: str(f, "brand") || null,
  }).eq("id", str(f, "product_id"));
  if (error) return { error: error.message };
  revalidatePath("/responsable/articles", "layout");
  return { ok: "Modèle enregistré." };
}

export async function addBarcode(f: FormData) {
  const { supabase } = await requireManager();
  const code = str(f, "code");
  if (code) await supabase.rpc("add_barcode", { p_variant_id: str(f, "variant_id"), p_code: code });
  revalidatePath(`/responsable/articles/${str(f, "variant_id")}`);
}

export async function removeBarcode(f: FormData) {
  const { supabase } = await requireManager();
  await supabase.from("barcodes").delete().eq("id", str(f, "id"));
  revalidatePath(`/responsable/articles/${str(f, "variant_id")}`);
}

export async function correctStock(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireManager();
  const qty = str(f, "quantity");
  if (!/^\d+$/.test(qty)) return { error: "Quantité invalide." };
  const { error } = await supabase.rpc("correct_stock", { p_variant_id: str(f, "variant_id"), p_new_quantity: parseInt(qty, 10), p_reason: str(f, "reason") });
  if (error) return { error: error.message };
  revalidatePath(`/responsable/articles/${str(f, "variant_id")}`);
  return { ok: "Stock corrigé." };
}


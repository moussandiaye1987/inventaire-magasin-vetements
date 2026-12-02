#!/usr/bin/env node
// Crée le premier compte responsable (et le magasin s'il n'existe pas encore).
// Usage : node scripts/create-manager.mjs --email resp@exemple.com --password "MotDePasse!" --name "Prénom Nom" [--store "Mon magasin"] [--currency EUR]
// Lit NEXT_PUBLIC_SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY dans l'environnement ou dans .env.local.
import { readFileSync, existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

if (existsSync(".env.local")) {
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => (cur.startsWith("--") ? [...acc, [cur.slice(2), arr[i + 1]]] : acc), []),
);
const { email, password, name, store = "Mon magasin", currency = "EUR" } = args;
if (!email || !password || !name) {
  console.error('Usage : node scripts/create-manager.mjs --email ... --password ... --name "..." [--store "..."] [--currency EUR]');
  process.exit(1);
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis (.env.local).");
  process.exit(1);
}
const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const { data: stores, error: e1 } = await admin.from("stores").select("id, name");
if (e1) throw e1;
let storeId;
if (stores.length === 0) {
  const { data, error } = await admin.from("stores").insert({ name: store, currency: currency.toUpperCase() }).select("id").single();
  if (error) throw error;
  storeId = data.id;
  console.log(`Magasin créé : ${store} (${currency.toUpperCase()})`);
} else if (stores.length === 1) {
  storeId = stores[0].id;
  console.log(`Magasin existant : ${stores[0].name}`);
} else {
  console.error("Plusieurs magasins existent : ce script ne gère que le premier lancement.");
  process.exit(1);
}

const { data: created, error: e2 } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } });
if (e2) throw e2;
const { error: e3 } = await admin.from("profiles").insert({ id: created.user.id, store_id: storeId, full_name: name, email, role: "manager" });
if (e3) {
  await admin.auth.admin.deleteUser(created.user.id);
  throw e3;
}
console.log(`Compte responsable créé pour ${name} <${email}>. Connectez-vous sur /connexion.`);

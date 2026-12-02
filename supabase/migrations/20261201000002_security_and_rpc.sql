-- Règles d'accès (RLS) et opérations métier.
-- Les écritures sensibles passent par des fonctions qui vérifient le rôle,
-- le magasin et l'état de l'inventaire dans la même transaction.

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.stores enable row level security;
alter table public.profiles enable row level security;
alter table public.zones enable row level security;
alter table public.products enable row level security;
alter table public.variants enable row level security;
alter table public.variant_costs enable row level security;
alter table public.barcodes enable row level security;
alter table public.inventory_sessions enable row level security;
alter table public.session_zones enable row level security;
alter table public.counts enable row level security;
alter table public.count_history enable row level security;
alter table public.stock_balances enable row level security;
alter table public.stock_movements enable row level security;

-- Lecture : membres actifs du magasin.
create policy stores_read on public.stores for select to authenticated
  using (id = public.current_store_id());
create policy profiles_read on public.profiles for select to authenticated
  using (store_id = public.current_store_id() and (public.is_manager() or id = auth.uid() or active));
create policy zones_read on public.zones for select to authenticated
  using (store_id = public.current_store_id());
create policy products_read on public.products for select to authenticated
  using (store_id = public.current_store_id());
create policy variants_read on public.variants for select to authenticated
  using (store_id = public.current_store_id());
create policy barcodes_read on public.barcodes for select to authenticated
  using (store_id = public.current_store_id());
create policy sessions_read on public.inventory_sessions for select to authenticated
  using (store_id = public.current_store_id());
create policy session_zones_read on public.session_zones for select to authenticated
  using (store_id = public.current_store_id());
create policy counts_read on public.counts for select to authenticated
  using (store_id = public.current_store_id());
create policy count_history_read on public.count_history for select to authenticated
  using (store_id = public.current_store_id());
create policy balances_read on public.stock_balances for select to authenticated
  using (store_id = public.current_store_id());

-- Réservé au responsable : coûts d'achat et journal des mouvements.
create policy costs_manager_all on public.variant_costs for all to authenticated
  using (store_id = public.current_store_id() and public.is_manager())
  with check (store_id = public.current_store_id() and public.is_manager());
create policy movements_manager_read on public.stock_movements for select to authenticated
  using (store_id = public.current_store_id() and public.is_manager());

-- Écritures directes du responsable sur le paramétrage et la fiche article.
create policy stores_manager_update on public.stores for update to authenticated
  using (id = public.current_store_id() and public.is_manager())
  with check (id = public.current_store_id());
create policy zones_manager_write on public.zones for all to authenticated
  using (store_id = public.current_store_id() and public.is_manager())
  with check (store_id = public.current_store_id() and public.is_manager());
create policy products_manager_update on public.products for update to authenticated
  using (store_id = public.current_store_id() and public.is_manager())
  with check (store_id = public.current_store_id());
create policy variants_manager_update on public.variants for update to authenticated
  using (store_id = public.current_store_id() and public.is_manager())
  with check (store_id = public.current_store_id());
create policy barcodes_manager_delete on public.barcodes for delete to authenticated
  using (store_id = public.current_store_id() and public.is_manager());

-- Les colonnes modifiables par le responsable via l'API sont limitées.
revoke update on public.variants from authenticated;
grant update (sale_price, photo_url, unit_weight_g, color, size, updated_at) on public.variants to authenticated;
revoke update on public.products from authenticated;
grant update (garment_type, model_name, brand, description, published_online) on public.products to authenticated;
revoke update on public.stores from authenticated;
grant update (name, currency) on public.stores to authenticated;
-- Pas d'écriture directe des comptages, sessions, soldes, mouvements ou profils : uniquement via les fonctions.
revoke insert, update, delete on public.counts, public.count_history, public.inventory_sessions,
  public.session_zones, public.stock_balances, public.stock_movements, public.profiles from authenticated;
revoke insert on public.products, public.variants, public.barcodes from authenticated;

-- ---------------------------------------------------------------------------
-- Vues (exécutées avec les droits de l'appelant)
-- ---------------------------------------------------------------------------
create view public.variant_catalog with (security_invoker = true) as
select v.id as variant_id, v.store_id, v.internal_ref, v.color, v.size, v.sale_price,
       v.photo_url, v.unit_weight_g, p.id as product_id, p.garment_type, p.model_name, p.brand,
       coalesce((select array_agg(b.code order by b.code) from public.barcodes b where b.variant_id = v.id), '{}') as barcodes
from public.variants v join public.products p on p.id = v.product_id;

create view public.stock_view with (security_invoker = true) as
select c.*, coalesce(sb.quantity, 0) as quantity, coalesce(sb.reserved, 0) as reserved,
       coalesce(sb.quantity, 0) - coalesce(sb.reserved, 0) as available
from public.variant_catalog c
left join public.stock_balances sb on sb.variant_id = c.variant_id and sb.store_id = c.store_id;

-- Totaux par variante pour une session (somme des zones).
create view public.session_variant_totals with (security_invoker = true) as
select c.session_id, c.variant_id, sum(c.quantity)::int as total, count(*)::int as zones_counted
from public.counts c group by c.session_id, c.variant_id;

-- ---------------------------------------------------------------------------
-- Catalogue : création par les employés, référence interne générée
-- ---------------------------------------------------------------------------
create or replace function public.create_product(p_garment_type text, p_model_name text, p_brand text default null)
returns public.products language plpgsql security definer set search_path = public as $$
declare v_store uuid := public.require_member(); r public.products;
begin
  if coalesce(btrim(p_garment_type), '') = '' or coalesce(btrim(p_model_name), '') = '' then
    raise exception 'Le type de vêtement et le modèle sont obligatoires';
  end if;
  insert into public.products (store_id, garment_type, model_name, brand, created_by)
  values (v_store, btrim(p_garment_type), btrim(p_model_name), nullif(btrim(p_brand), ''), auth.uid())
  returning * into r;
  return r;
end $$;

create or replace function public.create_variant(p_product_id uuid, p_color text, p_size text, p_barcode text default null)
returns public.variants language plpgsql security definer set search_path = public as $$
declare v_store uuid := public.require_member(); r public.variants;
begin
  if not exists (select 1 from public.products where id = p_product_id and store_id = v_store) then
    raise exception 'Modèle introuvable';
  end if;
  if coalesce(btrim(p_size), '') = '' then
    raise exception 'La taille est obligatoire (ou « Taille unique » / « Sans taille »)';
  end if;
  begin
    insert into public.variants (store_id, product_id, color, size, created_by)
    values (v_store, p_product_id, nullif(btrim(p_color), ''), btrim(p_size), auth.uid())
    returning * into r;
  exception when unique_violation then
    raise exception 'Cette variante (couleur et taille) existe déjà pour ce modèle';
  end;
  if coalesce(btrim(p_barcode), '') <> '' then
    insert into public.barcodes (store_id, code, variant_id, created_by)
    values (v_store, btrim(p_barcode), r.id, auth.uid());
  end if;
  return r;
end $$;

create or replace function public.add_barcode(p_variant_id uuid, p_code text)
returns public.barcodes language plpgsql security definer set search_path = public as $$
declare v_store uuid := public.require_member(); r public.barcodes;
begin
  if not exists (select 1 from public.variants where id = p_variant_id and store_id = v_store) then
    raise exception 'Variante introuvable';
  end if;
  insert into public.barcodes (store_id, code, variant_id, created_by)
  values (v_store, btrim(p_code), p_variant_id, auth.uid())
  on conflict (store_id, code, variant_id) do update set code = excluded.code
  returning * into r;
  return r;
end $$;

-- Recherche par code-barres, référence interne, modèle, type ou marque.
create or replace function public.search_variants(p_query text)
returns setof public.variant_catalog language sql stable security invoker set search_path = public as $$
  select c.* from public.variant_catalog c
  where c.store_id = public.current_store_id()
    and (
      btrim(p_query) = any (c.barcodes)
      or upper(c.internal_ref) = upper(btrim(p_query))
      or c.model_name ilike '%' || btrim(p_query) || '%'
      or c.garment_type ilike '%' || btrim(p_query) || '%'
      or coalesce(c.brand, '') ilike '%' || btrim(p_query) || '%'
      or c.internal_ref ilike '%' || btrim(p_query) || '%'
    )
  order by (btrim(p_query) = any (c.barcodes)) desc, c.model_name, c.color, c.size
  limit 50
$$;

-- ---------------------------------------------------------------------------
-- Sessions d'inventaire
-- ---------------------------------------------------------------------------
create or replace function public.open_inventory_session(p_name text, p_zone_ids uuid[] default null)
returns public.inventory_sessions language plpgsql security definer set search_path = public as $$
declare v_store uuid := public.require_manager(); r public.inventory_sessions;
begin
  if exists (select 1 from public.inventory_sessions where store_id = v_store and is_initial and status = 'validated') then
    raise exception 'Le stock initial de ce magasin est déjà validé. Utilisez une correction de stock.';
  end if;
  if exists (select 1 from public.inventory_sessions where store_id = v_store and status = 'open') then
    raise exception 'Une session d''inventaire est déjà ouverte';
  end if;
  insert into public.inventory_sessions (store_id, name, opened_by)
  values (v_store, coalesce(nullif(btrim(p_name), ''), 'Inventaire initial'), auth.uid())
  returning * into r;
  insert into public.session_zones (session_id, zone_id, store_id)
  select r.id, z.id, v_store from public.zones z
  where z.store_id = v_store and z.active and (p_zone_ids is null or z.id = any (p_zone_ids));
  if not found then
    raise exception 'Aucune zone active : créez au moins une zone';
  end if;
  return r;
end $$;

create or replace function public.add_zone_to_session(p_session_id uuid, p_zone_id uuid)
returns public.session_zones language plpgsql security definer set search_path = public as $$
declare v_store uuid := public.require_manager(); r public.session_zones;
begin
  if not exists (select 1 from public.inventory_sessions where id = p_session_id and store_id = v_store and status = 'open') then
    raise exception 'Session introuvable ou close';
  end if;
  if not exists (select 1 from public.zones where id = p_zone_id and store_id = v_store) then
    raise exception 'Zone introuvable';
  end if;
  insert into public.session_zones (session_id, zone_id, store_id) values (p_session_id, p_zone_id, v_store)
  on conflict (session_id, zone_id) do update set zone_id = excluded.zone_id
  returning * into r;
  return r;
end $$;

-- Enregistre la quantité totale d'une variante dans une zone.
-- p_expected_version : version vue par l'employé (0 = pas encore comptée).
-- En cas de modification concurrente, rien n'est écrit et la valeur enregistrée est renvoyée.
create or replace function public.save_count(
  p_session_zone_id uuid, p_variant_id uuid, p_quantity integer, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_member();
  v_sz public.session_zones;
  v_session public.inventory_sessions;
  v_count public.counts;
  v_name text;
begin
  if p_quantity is null or p_quantity < 0 then
    raise exception 'La quantité doit être un entier positif ou nul';
  end if;
  select * into v_sz from public.session_zones where id = p_session_zone_id and store_id = v_store for update;
  if not found then raise exception 'Zone de comptage introuvable'; end if;
  select * into v_session from public.inventory_sessions where id = v_sz.session_id;
  if v_session.status <> 'open' then raise exception 'Inventaire clôturé : passez par une correction de stock'; end if;
  if v_sz.status <> 'open' then raise exception 'Cette zone a été soumise. Le responsable doit la rouvrir.'; end if;
  if not exists (select 1 from public.variants where id = p_variant_id and store_id = v_store) then
    raise exception 'Variante introuvable';
  end if;

  select * into v_count from public.counts
  where session_zone_id = p_session_zone_id and variant_id = p_variant_id for update;

  if coalesce(v_count.version, 0) <> coalesce(p_expected_version, 0) then
    select full_name into v_name from public.profiles where id = v_count.updated_by;
    return jsonb_build_object('status', 'conflict', 'quantity', v_count.quantity, 'version', v_count.version,
      'updated_by', v_name, 'updated_at', v_count.updated_at);
  end if;

  if v_count.id is null then
    insert into public.counts (session_zone_id, session_id, store_id, variant_id, quantity, updated_by)
    values (p_session_zone_id, v_sz.session_id, v_store, p_variant_id, p_quantity, auth.uid())
    returning * into v_count;
    insert into public.count_history (count_id, session_zone_id, store_id, variant_id, old_quantity, new_quantity, changed_by)
    values (v_count.id, p_session_zone_id, v_store, p_variant_id, null, p_quantity, auth.uid());
  elsif v_count.quantity <> p_quantity then
    insert into public.count_history (count_id, session_zone_id, store_id, variant_id, old_quantity, new_quantity, changed_by)
    values (v_count.id, p_session_zone_id, v_store, p_variant_id, v_count.quantity, p_quantity, auth.uid());
    update public.counts set quantity = p_quantity, version = version + 1, updated_by = auth.uid(), updated_at = now()
    where id = v_count.id returning * into v_count;
  end if;

  select full_name into v_name from public.profiles where id = v_count.updated_by;
  return jsonb_build_object('status', 'saved', 'quantity', v_count.quantity, 'version', v_count.version,
    'updated_by', v_name, 'updated_at', v_count.updated_at);
end $$;

create or replace function public.submit_zone(p_session_zone_id uuid)
returns public.session_zones language plpgsql security definer set search_path = public as $$
declare v_store uuid := public.require_member(); r public.session_zones;
begin
  select * into r from public.session_zones where id = p_session_zone_id and store_id = v_store for update;
  if not found then raise exception 'Zone de comptage introuvable'; end if;
  if r.status = 'submitted' then return r; end if;
  if (select status from public.inventory_sessions where id = r.session_id) <> 'open' then
    raise exception 'Inventaire clôturé';
  end if;
  update public.session_zones
  set status = 'submitted', submitted_by = auth.uid(), submitted_at = now(), recount_requested = false
  where id = p_session_zone_id returning * into r;
  return r;
end $$;

create or replace function public.reopen_zone(p_session_zone_id uuid, p_note text default null)
returns public.session_zones language plpgsql security definer set search_path = public as $$
declare v_store uuid := public.require_manager(); r public.session_zones;
begin
  select * into r from public.session_zones where id = p_session_zone_id and store_id = v_store for update;
  if not found then raise exception 'Zone de comptage introuvable'; end if;
  if (select status from public.inventory_sessions where id = r.session_id) <> 'open' then
    raise exception 'Inventaire clôturé';
  end if;
  update public.session_zones
  set status = 'open', recount_requested = true, recount_note = nullif(btrim(p_note), ''),
      submitted_by = null, submitted_at = null
  where id = p_session_zone_id returning * into r;
  return r;
end $$;

-- Valide l'inventaire : fige les comptages, crée les soldes et les mouvements initiaux
-- et clôt la session dans une seule transaction. Une demande répétée renvoie le résultat existant.
create or replace function public.validate_inventory(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_store uuid := public.require_manager();
  v_session public.inventory_sessions;
  v_open int;
  v_variants int;
  v_pieces bigint;
  v_summary jsonb;
begin
  select * into v_session from public.inventory_sessions
  where id = p_session_id and store_id = v_store for update;
  if not found then raise exception 'Session introuvable'; end if;
  if v_session.status = 'validated' then
    return v_session.validation_summary || jsonb_build_object('already_validated', true);
  end if;

  select count(*) into v_open from public.session_zones where session_id = p_session_id and status <> 'submitted';
  if v_open > 0 then
    raise exception 'Validation impossible : % zone(s) non soumise(s)', v_open;
  end if;
  if v_session.is_initial and exists (select 1 from public.stock_balances where store_id = v_store) then
    raise exception 'Un stock initial existe déjà pour ce magasin';
  end if;

  insert into public.stock_balances (store_id, variant_id, quantity)
  select v_store, t.variant_id, t.total from public.session_variant_totals t where t.session_id = p_session_id;

  insert into public.stock_movements (store_id, variant_id, type, quantity_delta, balance_after, inventory_session_id, reason, created_by)
  select v_store, t.variant_id, 'initial', t.total, t.total, p_session_id, 'Inventaire initial', auth.uid()
  from public.session_variant_totals t where t.session_id = p_session_id;

  select count(*), coalesce(sum(total), 0) into v_variants, v_pieces
  from public.session_variant_totals where session_id = p_session_id;
  v_summary := jsonb_build_object('session_id', p_session_id, 'variants', v_variants, 'pieces', v_pieces,
    'validated_at', now(), 'already_validated', false);

  update public.inventory_sessions
  set status = 'validated', validated_by = auth.uid(), validated_at = now(), validation_summary = v_summary
  where id = p_session_id;
  return v_summary;
end $$;

-- Après clôture : toute correction passe par un mouvement motivé et attribué.
create or replace function public.correct_stock(p_variant_id uuid, p_new_quantity integer, p_reason text)
returns public.stock_balances language plpgsql security definer set search_path = public as $$
declare v_store uuid := public.require_manager(); v_bal public.stock_balances; v_delta int;
begin
  if p_new_quantity is null or p_new_quantity < 0 then raise exception 'Quantité invalide'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Le motif de la correction est obligatoire'; end if;
  if not exists (select 1 from public.inventory_sessions where store_id = v_store and is_initial and status = 'validated') then
    raise exception 'Le stock initial n''est pas encore validé';
  end if;
  if not exists (select 1 from public.variants where id = p_variant_id and store_id = v_store) then
    raise exception 'Variante introuvable';
  end if;
  insert into public.stock_balances (store_id, variant_id, quantity) values (v_store, p_variant_id, 0)
  on conflict do nothing;
  select * into v_bal from public.stock_balances where store_id = v_store and variant_id = p_variant_id for update;
  v_delta := p_new_quantity - v_bal.quantity;
  if v_delta = 0 then return v_bal; end if;
  if p_new_quantity < v_bal.reserved then raise exception 'Quantité inférieure aux pièces réservées'; end if;
  update public.stock_balances set quantity = p_new_quantity, updated_at = now()
  where store_id = v_store and variant_id = p_variant_id returning * into v_bal;
  insert into public.stock_movements (store_id, variant_id, type, quantity_delta, balance_after, reason, created_by)
  values (v_store, p_variant_id, 'correction', v_delta, p_new_quantity, btrim(p_reason), auth.uid());
  return v_bal;
end $$;

-- Gestion de l'équipe (le compte d'authentification est créé côté serveur).
create or replace function public.set_member_status(p_user_id uuid, p_active boolean, p_role public.member_role default null)
returns public.profiles language plpgsql security definer set search_path = public as $$
declare v_store uuid := public.require_manager(); r public.profiles;
begin
  if p_user_id = auth.uid() and (not p_active or p_role = 'employee') then
    raise exception 'Vous ne pouvez pas désactiver ou rétrograder votre propre compte';
  end if;
  update public.profiles set active = p_active, role = coalesce(p_role, role), updated_at = now()
  where id = p_user_id and store_id = v_store returning * into r;
  if not found then raise exception 'Membre introuvable'; end if;
  return r;
end $$;

-- Fonctions accessibles uniquement aux utilisateurs connectés.
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant select on public.variant_catalog, public.stock_view, public.session_variant_totals to authenticated;

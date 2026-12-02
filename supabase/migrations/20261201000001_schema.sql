-- Phase 1 : inventaire initial. Structure prévue pour la caisse (phase 2)
-- et la boutique en ligne (phase 3) qui partagent le même stock.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.member_role as enum ('employee', 'manager');
create type public.inventory_status as enum ('open', 'validated');
create type public.zone_count_status as enum ('open', 'submitted');
create type public.movement_type as enum (
  'initial',      -- stock initial créé par la validation de l'inventaire
  'correction',   -- correction motivée après clôture
  'receipt',      -- arrivage (phase 2)
  'sale',         -- vente caisse ou en ligne (phases 2 et 3)
  'sale_cancel',  -- annulation de vente (phase 2)
  'return'        -- retour revendable (phase 2)
);

-- ---------------------------------------------------------------------------
-- Magasins et membres
-- ---------------------------------------------------------------------------
create table public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  currency char(3) not null default 'EUR',
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  store_id uuid not null references public.stores (id),
  full_name text not null,
  email text,
  role public.member_role not null default 'employee',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.profiles (store_id);

-- Fonctions d'autorisation. Un compte désactivé n'a plus de magasin courant :
-- toutes les règles d'accès lui refusent alors l'accès, même avec une session ouverte.
create or replace function public.current_store_id()
returns uuid language sql stable security definer set search_path = public as $$
  select store_id from public.profiles where id = auth.uid() and active
$$;

create or replace function public.is_manager()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and active and role = 'manager'
  )
$$;

create or replace function public.require_member()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_store uuid;
begin
  v_store := public.current_store_id();
  if v_store is null then
    raise exception 'Accès refusé : compte inconnu ou désactivé' using errcode = '42501';
  end if;
  return v_store;
end $$;

create or replace function public.require_manager()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_store uuid;
begin
  v_store := public.require_member();
  if not public.is_manager() then
    raise exception 'Accès réservé au responsable' using errcode = '42501';
  end if;
  return v_store;
end $$;

-- ---------------------------------------------------------------------------
-- Zones de comptage (rayons, réserve, vitrine...)
-- ---------------------------------------------------------------------------
create table public.zones (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (store_id, name)
);

-- ---------------------------------------------------------------------------
-- Catalogue : modèle -> variantes (couleur x taille) -> codes-barres
-- ---------------------------------------------------------------------------
create sequence public.internal_ref_seq start 1;

create table public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  garment_type text not null,          -- ex. « Pantalon », « Robe »
  model_name text not null,            -- ex. « Jean slim Léa »
  brand text,
  description text,
  published_online boolean not null default false,  -- phase 3
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index on public.products (store_id);

create table public.variants (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  product_id uuid not null references public.products (id) on delete restrict,
  color text,                          -- null si non applicable
  size text not null,                  -- « M », « 38 », « Taille unique », « Sans taille »
  color_key text generated always as (coalesce(lower(btrim(color)), '')) stored,
  internal_ref text not null unique
    default ('VT-' || lpad(nextval('public.internal_ref_seq')::text, 6, '0')),
  sale_price numeric(12, 2) check (sale_price >= 0),
  photo_url text,
  unit_weight_g integer check (unit_weight_g > 0),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, color_key, size)
);
create index on public.variants (store_id);
create index on public.variants (product_id);

-- Coût d'achat séparé : seul le responsable peut le lire ou l'écrire.
create table public.variant_costs (
  variant_id uuid primary key references public.variants (id) on delete cascade,
  store_id uuid not null references public.stores (id),
  purchase_cost numeric(12, 2) not null check (purchase_cost >= 0),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);

-- Un code fournisseur peut correspondre à plusieurs variantes.
create table public.barcodes (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  code text not null check (length(btrim(code)) > 0),
  variant_id uuid not null references public.variants (id) on delete cascade,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (store_id, code, variant_id)
);
create index on public.barcodes (store_id, code);

-- ---------------------------------------------------------------------------
-- Inventaire : session -> zones de la session -> comptages courants + historique
-- ---------------------------------------------------------------------------
create table public.inventory_sessions (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  name text not null,
  is_initial boolean not null default true,
  status public.inventory_status not null default 'open',
  opened_by uuid references public.profiles (id),
  opened_at timestamptz not null default now(),
  validated_by uuid references public.profiles (id),
  validated_at timestamptz,
  validation_summary jsonb
);
-- Une seule session ouverte et un seul inventaire initial validé par magasin.
create unique index inventory_one_open_per_store
  on public.inventory_sessions (store_id) where status = 'open';
create unique index inventory_one_initial_per_store
  on public.inventory_sessions (store_id) where is_initial and status = 'validated';

create table public.session_zones (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.inventory_sessions (id) on delete cascade,
  zone_id uuid not null references public.zones (id),
  store_id uuid not null references public.stores (id),
  status public.zone_count_status not null default 'open',
  submitted_by uuid references public.profiles (id),
  submitted_at timestamptz,
  recount_requested boolean not null default false,
  recount_note text,
  unique (session_id, zone_id)
);

-- Comptage courant : une ligne par session, zone et variante.
-- L'absence de ligne signifie « pas encore compté », 0 signifie « compté : aucune pièce ».
create table public.counts (
  id uuid primary key default gen_random_uuid(),
  session_zone_id uuid not null references public.session_zones (id) on delete cascade,
  session_id uuid not null references public.inventory_sessions (id) on delete cascade,
  store_id uuid not null references public.stores (id),
  variant_id uuid not null references public.variants (id),
  quantity integer not null check (quantity >= 0),
  version integer not null default 1,
  updated_by uuid not null references public.profiles (id),
  updated_at timestamptz not null default now(),
  unique (session_zone_id, variant_id)
);
create index on public.counts (session_id, variant_id);

create table public.count_history (
  id bigint generated always as identity primary key,
  count_id uuid not null references public.counts (id) on delete cascade,
  session_zone_id uuid not null references public.session_zones (id) on delete cascade,
  store_id uuid not null references public.stores (id),
  variant_id uuid not null references public.variants (id),
  old_quantity integer,
  new_quantity integer not null,
  changed_by uuid not null references public.profiles (id),
  changed_at timestamptz not null default now()
);
create index on public.count_history (session_zone_id, variant_id);

-- ---------------------------------------------------------------------------
-- Stock : soldes par magasin et journal des mouvements
-- ---------------------------------------------------------------------------
create table public.stock_balances (
  store_id uuid not null references public.stores (id),
  variant_id uuid not null references public.variants (id),
  quantity integer not null check (quantity >= 0),
  reserved integer not null default 0 check (reserved >= 0 and reserved <= quantity), -- phase 3
  updated_at timestamptz not null default now(),
  primary key (store_id, variant_id)
);

create table public.stock_movements (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.stores (id),
  variant_id uuid not null references public.variants (id),
  type public.movement_type not null,
  quantity_delta integer not null,
  balance_after integer not null,
  reason text,
  inventory_session_id uuid references public.inventory_sessions (id),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  constraint correction_needs_reason
    check (type <> 'correction' or length(btrim(coalesce(reason, ''))) > 0)
);
create index on public.stock_movements (store_id, variant_id, created_at);
-- Un seul mouvement initial par variante, même en cas de validation répétée.
create unique index stock_one_initial_per_variant
  on public.stock_movements (variant_id) where type = 'initial';

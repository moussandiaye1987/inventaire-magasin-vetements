-- Scénarios du cahier des charges, joués avec les droits réels (rôle authenticated + RLS).
\set QUIET on

-- Données : un magasin, un responsable, deux employés.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'resp@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'emp1@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'emp2@test.local');
insert into public.stores (id, name) values ('10000000-0000-0000-0000-000000000001', 'Magasin test');
insert into public.profiles (id, store_id, full_name, role) values
  ('00000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-000000000001', 'Responsable', 'manager'),
  ('00000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-000000000001', 'Awa', 'employee'),
  ('00000000-0000-0000-0000-0000000000b2', '10000000-0000-0000-0000-000000000001', 'Ibou', 'employee');

create or replace function pg_temp.act_as(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p::text, false);
end $$;
create or replace function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'ÉCHEC : %', label; end if;
  raise notice 'OK : %', label;
end $$;
create table pg_temp.ids (k text primary key, v uuid);
grant all on pg_temp.ids to authenticated;

set role authenticated;

-- Le responsable crée deux zones et ouvre l'inventaire.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
insert into public.zones (store_id, name) values
  (public.current_store_id(), 'Rayon femme'), (public.current_store_id(), 'Réserve');
select public.open_inventory_session('Inventaire initial', null);
insert into pg_temp.ids select 'session', id from public.inventory_sessions;
insert into pg_temp.ids select 'zA', sz.id from public.session_zones sz join public.zones z on z.id = sz.zone_id where z.name = 'Rayon femme';
insert into pg_temp.ids select 'zB', sz.id from public.session_zones sz join public.zones z on z.id = sz.zone_id where z.name = 'Réserve';

-- Un employé ne peut pas créer de zone.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  begin
    insert into public.zones (store_id, name) values (public.current_store_id(), 'Vitrine');
    raise exception 'ÉCHEC : un employé a créé une zone';
  exception when insufficient_privilege then raise notice 'OK : employé ne peut pas créer de zone';
  end;
end $$;

-- Un employé crée un modèle avec deux tailles ; même code fournisseur pour les deux.
do $$
declare p public.products; v1 public.variants; v2 public.variants;
begin
  p := public.create_product('Pantalon', 'Jean slim Léa', 'Marque X');
  v1 := public.create_variant(p.id, 'Bleu', '38', '3601234567890');
  v2 := public.create_variant(p.id, 'Bleu', '40', '3601234567890');
  insert into pg_temp.ids values ('v38', v1.id), ('v40', v2.id);
  perform pg_temp.check(v1.internal_ref <> v2.internal_ref and v1.internal_ref like 'VT-%', 'références internes uniques générées');
  perform pg_temp.check((select count(*) from public.search_variants('3601234567890')) = 2, 'un code renvoie plusieurs variantes à choisir');
  begin
    perform public.create_variant(p.id, 'bleu ', '38', null);
    raise exception 'ÉCHEC : doublon de variante accepté';
  exception when others then
    if sqlerrm like 'ÉCHEC%' then raise; end if;
    raise notice 'OK : doublon couleur/taille refusé';
  end;
end $$;

-- Article sans étiquette : référence interne seule, retrouvable par recherche.
do $$
declare p public.products; v public.variants;
begin
  p := public.create_product('Accessoire', 'Foulard soie');
  v := public.create_variant(p.id, null, 'Sans taille', null);
  insert into pg_temp.ids values ('vfoulard', v.id);
  perform pg_temp.check((select count(*) from public.search_variants(v.internal_ref)) = 1, 'article sans étiquette retrouvé par sa référence interne');
  perform pg_temp.check((select count(*) from public.search_variants('foulard')) = 1, 'recherche par nom');
end $$;

-- Comptage : 4 dans la zone A, 6 dans la zone B, correction de 6 à 7 => total 11.
do $$
declare r jsonb; vid uuid := (select v from pg_temp.ids where k = 'v38');
begin
  r := public.save_count((select v from pg_temp.ids where k = 'zA'), vid, 4, 0);
  perform pg_temp.check(r->>'status' = 'saved' and (r->>'quantity')::int = 4, 'zone A : 4 enregistré');
end $$;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
do $$
declare r jsonb; vid uuid := (select v from pg_temp.ids where k = 'v38'); zb uuid := (select v from pg_temp.ids where k = 'zB');
begin
  r := public.save_count(zb, vid, 6, 0);
  perform pg_temp.check((r->>'version')::int = 1, 'zone B : 6 enregistré');
  r := public.save_count(zb, vid, 7, 1);
  perform pg_temp.check((r->>'quantity')::int = 7 and (r->>'version')::int = 2, 'correction 6 -> 7 remplace la valeur');
  perform pg_temp.check((select total from public.session_variant_totals where variant_id = vid) = 11, 'total des zones = 11');
  -- Modification concurrente : version obsolète => valeur enregistrée renvoyée, rien écrit.
  r := public.save_count(zb, vid, 9, 1);
  perform pg_temp.check(r->>'status' = 'conflict' and (r->>'quantity')::int = 7 and r->>'updated_by' = 'Ibou', 'conflit : valeur enregistrée montrée');
  perform pg_temp.check((select count(*) from public.count_history where variant_id = vid) = 3, 'historique conservé (auteur, heure)');
  -- Zéro compté différent de pas compté.
  r := public.save_count(zb, (select v from pg_temp.ids where k = 'vfoulard'), 0, 0);
  perform pg_temp.check(exists (select 1 from public.counts where variant_id = (select v from pg_temp.ids where k = 'vfoulard') and quantity = 0)
    and not exists (select 1 from public.counts where variant_id = (select v from pg_temp.ids where k = 'v40')), 'zéro distinct de « à compter »');
  begin
    perform public.save_count(zb, vid, -1, 2);
    raise exception 'ÉCHEC : quantité négative acceptée';
  exception when others then
    if sqlerrm like 'ÉCHEC%' then raise; end if;
    raise notice 'OK : quantité négative refusée';
  end;
  -- Tailles séparées.
  perform public.save_count(zb, (select v from pg_temp.ids where k = 'v40'), 2, 0);
  perform pg_temp.check((select total from public.session_variant_totals where variant_id = (select v from pg_temp.ids where k = 'v40')) = 2, 'taille 40 comptée séparément de la 38');
end $$;

-- Écriture directe interdite aux employés.
do $$ begin
  begin
    update public.counts set quantity = 100;
    raise exception 'ÉCHEC : écriture directe d''un comptage';
  exception when insufficient_privilege then raise notice 'OK : pas d''écriture directe des comptages';
  end;
end $$;

-- Soumission des zones ; validation refusée tant qu'une zone est ouverte ; recomptage.
do $$ begin perform public.submit_zone((select v from pg_temp.ids where k = 'zB')); end $$;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  begin
    perform public.validate_inventory((select v from pg_temp.ids where k = 'session'));
    raise exception 'ÉCHEC : validation avec une zone ouverte';
  exception when others then
    if sqlerrm like 'ÉCHEC%' then raise; end if;
    raise notice 'OK : validation refusée tant qu''une zone est ouverte';
  end;
  perform public.reopen_zone((select v from pg_temp.ids where k = 'zB'), 'Recompter le jean');
  perform pg_temp.check((select status from public.session_zones where id = (select v from pg_temp.ids where k = 'zB')) = 'open', 'zone rouverte pour recomptage');
end $$;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  begin
    perform public.validate_inventory((select v from pg_temp.ids where k = 'session'));
    raise exception 'ÉCHEC : un employé a validé';
  exception when insufficient_privilege then raise notice 'OK : un employé ne peut pas valider';
  end;
  perform public.submit_zone((select v from pg_temp.ids where k = 'zA'));
  perform public.submit_zone((select v from pg_temp.ids where k = 'zB'));
end $$;

-- Coûts d'achat : invisibles pour l'employé.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
insert into public.variant_costs (variant_id, store_id, purchase_cost)
select v, public.current_store_id(), 12.50 from pg_temp.ids where k = 'v38';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  perform pg_temp.check((select count(*) from public.variant_costs) = 0, 'employé : aucun coût lisible');
  begin
    insert into public.variant_costs (variant_id, store_id, purchase_cost)
    values ((select v from pg_temp.ids where k = 'v40'), public.current_store_id(), 1);
    raise exception 'ÉCHEC : employé a écrit un coût';
  exception when insufficient_privilege then raise notice 'OK : employé ne peut pas écrire un coût';
  end;
  perform pg_temp.check((select count(*) from public.stock_movements) = 0, 'employé : journal des mouvements non lisible');
end $$;

-- Validation, puis validation répétée : un seul stock initial.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
do $$
declare r1 jsonb; r2 jsonb; s uuid := (select v from pg_temp.ids where k = 'session');
begin
  r1 := public.validate_inventory(s);
  r2 := public.validate_inventory(s);
  perform pg_temp.check((r1->>'pieces')::int = 13 and (r2->>'already_validated')::boolean, 'validation répétée renvoie le résultat existant');
  perform pg_temp.check((select count(*) from public.stock_movements where type = 'initial') = 3, 'un seul mouvement initial par variante');
  perform pg_temp.check((select quantity from public.stock_view where variant_id = (select v from pg_temp.ids where k = 'v38')) = 11, 'stock validé du jean 38 = 11');
  begin
    perform public.open_inventory_session('Deuxième', null);
    raise exception 'ÉCHEC : second inventaire initial';
  exception when others then
    if sqlerrm like 'ÉCHEC%' then raise; end if;
    raise notice 'OK : un seul stock initial par magasin';
  end;
end $$;

-- Après clôture : comptage figé, correction motivée et attribuée.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  begin
    perform public.save_count((select v from pg_temp.ids where k = 'zA'), (select v from pg_temp.ids where k = 'v38'), 5, 1);
    raise exception 'ÉCHEC : comptage modifié après clôture';
  exception when others then
    if sqlerrm like 'ÉCHEC%' then raise; end if;
    raise notice 'OK : comptages figés après validation';
  end;
end $$;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  begin
    perform public.correct_stock((select v from pg_temp.ids where k = 'v38'), 10, '  ');
    raise exception 'ÉCHEC : correction sans motif';
  exception when others then
    if sqlerrm like 'ÉCHEC%' then raise; end if;
    raise notice 'OK : correction sans motif refusée';
  end;
  perform public.correct_stock((select v from pg_temp.ids where k = 'v38'), 10, 'Pièce abîmée');
  perform pg_temp.check((select quantity from public.stock_view where variant_id = (select v from pg_temp.ids where k = 'v38')) = 10
    and exists (select 1 from public.stock_movements where type = 'correction' and quantity_delta = -1 and reason = 'Pièce abîmée'
                and created_by = '00000000-0000-0000-0000-0000000000a1'), 'correction motivée et attribuée');
  -- Désactivation d'un employé.
  perform public.set_member_status('00000000-0000-0000-0000-0000000000b1', false);
end $$;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  perform pg_temp.check((select count(*) from public.stock_view) = 0 and (select count(*) from public.zones) = 0, 'compte désactivé : plus aucun accès');
end $$;
reset role;

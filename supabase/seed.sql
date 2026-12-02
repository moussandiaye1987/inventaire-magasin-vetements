-- Données fictives pour l'environnement de test uniquement (ne pas exécuter en production).
insert into public.stores (id, name, currency)
values ('11111111-1111-1111-1111-111111111111', 'Magasin démo', 'EUR')
on conflict (id) do nothing;

insert into public.zones (store_id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Rayon femme'),
  ('11111111-1111-1111-1111-111111111111', 'Rayon homme'),
  ('11111111-1111-1111-1111-111111111111', 'Réserve'),
  ('11111111-1111-1111-1111-111111111111', 'Vitrine')
on conflict do nothing;

with p as (
  insert into public.products (store_id, garment_type, model_name, brand) values
    ('11111111-1111-1111-1111-111111111111', 'Jean', 'Jean slim Léa', 'Démo Denim'),
    ('11111111-1111-1111-1111-111111111111', 'T-shirt', 'T-shirt basique coton', 'Démo Basics'),
    ('11111111-1111-1111-1111-111111111111', 'Robe', 'Robe wax Awa', null),
    ('11111111-1111-1111-1111-111111111111', 'Accessoire', 'Foulard soie', null),
    ('11111111-1111-1111-1111-111111111111', 'Chemise', 'Chemise lin Malick', 'Démo Atelier')
  returning id, model_name
), v as (
  insert into public.variants (store_id, product_id, color, size, sale_price)
  select '11111111-1111-1111-1111-111111111111', p.id, x.color, x.size, x.price
  from p join (values
    ('Jean slim Léa', 'Bleu brut', '36', 49.90), ('Jean slim Léa', 'Bleu brut', '38', 49.90),
    ('Jean slim Léa', 'Bleu brut', '40', 49.90), ('Jean slim Léa', 'Noir', '38', 49.90),
    ('T-shirt basique coton', 'Blanc', 'S', 12.00), ('T-shirt basique coton', 'Blanc', 'M', 12.00),
    ('T-shirt basique coton', 'Blanc', 'L', 12.00), ('T-shirt basique coton', 'Noir', 'M', 12.00),
    ('Robe wax Awa', 'Multicolore', 'Taille unique', 65.00),
    ('Foulard soie', null, 'Sans taille', 25.00),
    ('Chemise lin Malick', 'Beige', 'M', 39.00), ('Chemise lin Malick', 'Beige', 'L', 39.00)
  ) as x(model, color, size, price) on x.model = p.model_name
  returning id, product_id, color, size
)
insert into public.barcodes (store_id, code, variant_id)
select '11111111-1111-1111-1111-111111111111',
  case when p.model_name = 'Jean slim Léa' then '3601000000011'           -- un code fournisseur pour plusieurs tailles
       when p.model_name = 'T-shirt basique coton' then '360200000' || v.size || coalesce(left(v.color, 1), '')
       when p.model_name = 'Robe wax Awa' then '3603000000033'
       when p.model_name = 'Chemise lin Malick' then '360500000' || v.size
  end, v.id
from v join p on p.id = v.product_id
where p.model_name <> 'Foulard soie';  -- le foulard n'a pas d'étiquette : référence interne seulement

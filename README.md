# Inventaire magasin de vêtements

Web app privée, en français et pensée pour téléphone, pour inventorier un magasin de vêtements.
**Phase 1 (cette version) : inventaire initial.** Les données sont déjà structurées pour la caisse (phase 2)
et la boutique en ligne (phase 3), qui utiliseront le même stock.

Stack : Next.js 16 + TypeScript, Supabase (Auth + PostgreSQL). Les droits sont appliqués dans la base (RLS
et fonctions SQL) et vérifiés côté serveur.

## Ce que fait la phase 1

**Employé** : se connecte, choisit une zone ouverte, scanne un code-barres avec la caméra (HTTPS) ou recherche
par nom, référence interne (`VT-000123`) ou code. Si un code correspond à plusieurs variantes, l'app demande
laquelle. Si le code est inconnu, il retrouve l'article par son nom et lui associe le code, ou crée le modèle ou
la variante. Il saisit la **quantité totale dans la zone** (une nouvelle saisie remplace la précédente), voit
l'état de la sauvegarde, peut reprendre plus tard, puis soumet la zone. En cas de modification concurrente,
l'app montre la valeur enregistrée par le collègue avant toute nouvelle correction.

**Responsable** : crée et désactive les comptes, configure les zones, la devise et le nom du magasin, ouvre
l'inventaire, compare les zones (« — » = pas compté, « 0 » = compté sans pièce), demande un recomptage, valide
l'inventaire (seulement quand toutes les zones sont soumises), consulte et exporte le stock en CSV, complète
prix de vente, coût d'achat, photo et poids, et corrige le stock après clôture avec un motif obligatoire.

Règles garanties par la base :
- un comptage courant par session, zone et variante, avec historique (auteur, heure, ancienne et nouvelle valeur) ;
- validation en une transaction : soldes + mouvements « stock initial », session close, comptages figés ;
- validation répétée : renvoie le résultat existant ; un seul stock initial par magasin, un seul mouvement initial par variante ;
- les employés ne lisent ni n'écrivent les coûts, ne gèrent pas les comptes, ne valident pas ;
- un compte désactivé perd l'accès aux données immédiatement, même avec une session ouverte.

## Démarrage

1. Créez un projet Supabase dédié.
2. Appliquez les migrations de `supabase/migrations/` dans l'ordre (éditeur SQL de Supabase ou `supabase db push`).
3. Environnement de test uniquement : exécutez `supabase/seed.sql` (magasin, zones et articles fictifs).
4. Copiez `.env.example` en `.env.local` et renseignez l'URL, la clé publique et la clé secrète (service role).
5. `npm install`
6. Créez le premier compte responsable :
   ```bash
   npm run create-manager -- --email vous@exemple.com --password "MotDePasseProvisoire" --name "Votre nom" --store "Nom du magasin" --currency EUR
   ```
   (Si `seed.sql` a été exécuté, le compte est rattaché au « Magasin démo ».)
7. `npm run dev`, puis ouvrez http://localhost:3000/connexion.

Dans Supabase > Authentication > Providers, laissez l'email activé et **désactivez les inscriptions publiques**
(« Allow new users to sign up ») : les comptes sont créés par le responsable.

### Mise en ligne (Netlify)

Reliez le dépôt à Netlify (le fichier `netlify.toml` est prêt) et ajoutez les trois variables de `.env.example`
dans les variables d'environnement du site. Netlify sert le site en HTTPS, nécessaire pour la caméra.

## Vérifications

```bash
npm run test:db     # migrations + scénarios du cahier des charges sur un PostgreSQL local jetable
npm run typecheck
npm run build
```

`npm run test:db` vérifie notamment : deux zones à 4 et 6 puis correction de 6 à 7 = total 11 ; tailles
séparées ; référence interne sans étiquette ; code partagé par plusieurs variantes ; conflit de saisie ; zéro
distinct de « pas compté » ; validation refusée tant qu'une zone est ouverte ; validation répétée ; un seul
stock initial ; coûts et journal invisibles pour un employé ; corrections motivées après clôture ; compte désactivé.

## Hypothèses et suite

- Un magasin, connexion Internet disponible pendant la saisie, inventaire **sans ventes simultanées**.
  Si les ventes doivent continuer pendant l'inventaire, il faudra enregistrer ces ventes dès la phase 1 et
  définir comment les rapprocher des comptages (le stock initial serait sinon faussé des pièces vendues).
- La table `stock_balances` a déjà une colonne `reserved` et `stock_movements` les types vente, retour,
  arrivage et annulation, pour les phases 2 et 3.
- À tester sur les téléphones du magasin : scan caméra (Android Chrome, iPhone Safari), éclairage de la réserve,
  codes-barres abîmés, refus de la caméra puis recherche manuelle, réseau dans la réserve.

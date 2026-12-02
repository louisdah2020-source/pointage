# Migration des données du projet vers Supabase

Ce dossier contient les scripts pour migrer les données historiques depuis MySQL vers Supabase.

## Synchroniser les rapports mensuels Excel

Le classeur historique est stocké dans le bucket Supabase privé `performance-reports`,
à l'emplacement `reporting-mensuel.xlsx`. Son contenu est importé dans
`monthly_performance_reports` par le workflow GitHub Actions
`.github/workflows/sync-performance-reports.yml`.

### Configuration initiale

1. Exécuter `scripts/migrations/add_monthly_performance_reports.sql` dans l'éditeur SQL Supabase.
   Les rapports déjà enregistrés sont conservés et rattachés à UNADEV.
2. Configurer sur Vercel les variables serveur `SUPABASE_URL`,
   `SUPABASE_SERVICE_ROLE_KEY` et `PERFORMANCE_UPLOAD_PASSWORD`. Utiliser un code aléatoire
   d'au moins 16 caractères; la clé `service_role` ne doit jamais être ajoutée au navigateur.
3. Dans l'application, ouvrir l'espace Manager, choisir UNADEV ou APF, saisir le code sécurisé
   de dépôt, choisir le classeur `.xlsx` puis cliquer **Déposer et synchroniser le classeur**.
   Le serveur conserve chaque dépôt sous un chemin unique du bucket privé `performance-reports`
   et importe ses statistiques immédiatement. Les rapports sont séparés par campagne et période;
   un redépôt pour la même campagne et la même période met à jour ses statistiques.

Les agents peuvent sélectionner la campagne et le mois à consulter dans leurs statistiques de
rapports. La taille maximale actuelle du classeur reste de 3 Mo.
Les feuilles hebdomadaires sans dates dans leur en-tête utilisent le numéro ISO de leur onglet
(par exemple `S49`) et la période de la feuille « Recap Mois » pour déterminer leur semaine.

Le workflow **Synchroniser les rapports de performance** reste disponible dans GitHub Actions
pour réimporter le fichier historique déjà stocké. Après un remplacement manuel dans Storage,
lancer ce workflow; un dépôt depuis l'application effectue déjà l'import.

Pour tester l'importateur localement, installer les dépendances avec `npm ci`, puis lancer
`npm test`. L'import complet requiert également les deux variables d'environnement Supabase.
Les statistiques quotidiennes CSV existantes sont indépendantes de ces rapports Excel.

La sélection d'un nom dans l'application n'est pas une authentification. Comme les autres
données accessibles par le client public de l'application, les rapports importés sont
lisibles par les visiteurs de l'application; une confidentialité par agent nécessite une
authentification et des règles RLS adaptées.

## 1) Vérification rapide

```bash
php scripts/check_mysql_data.php
```

## 2) Migration des données du 01/09/2026 à aujourd'hui

Avant de lancer :

- vérifier que le schéma Supabase contient les tables attendues
- vérifier la clé publique Supabase configurée dans le front

Puis lancer :

```bash
php scripts/migrate_to_supabase.php
```

## 3) Remarques

- Le script cible les enregistrements depuis 2026-09-01.
- Les tables sont envoyées via l'API REST Supabase.
- Les données doublonnées sont gérées par upsert sur les clés métier.
- Les identifiants MySQL sont actuellement hardcodés dans le script pour un usage local de migration.

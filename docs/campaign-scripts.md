# Scripts de campagne

Les managers déposent les scripts PDF, Word `.doc` et Word `.docx` depuis l’espace Manager. Chaque document est associé à une campagne (UNADEV ou APF) et à un titre. Les agents choisissent leur campagne dans leur espace après avoir sélectionné leur profil.

## Configuration Supabase

Avant le déploiement, exécuter `scripts/migrations/add_campaign_scripts.sql` dans l’éditeur SQL Supabase. Cette migration crée la table de métadonnées et le bucket privé `campaign-scripts`.

Configurer sur Vercel les variables serveur déjà utilisées par l’application :

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `PERFORMANCE_UPLOAD_PASSWORD` (code sécurisé de dépôt, minimum 16 caractères)

La clé `service_role` ne doit jamais être exposée dans le navigateur. Les fonctions serveur conservent les fichiers dans le bucket privé et remettent aux agents des liens de lecture signés valables cinq minutes.

La taille maximale d’un document est de 3 Mo. La fonction accepte les formats `.pdf`, `.doc` et `.docx`.

## Accès

Le choix d’un profil agent dans l’application n’est pas une connexion personnelle. Conformément au fonctionnement demandé, les scripts sont accessibles à toute personne pouvant ouvrir l’application et choisir un profil. Le dépôt reste protégé par le code `PERFORMANCE_UPLOAD_PASSWORD`.

# Notifications de fond

L’application envoie des notifications push pour les nouveaux tickets IT aux appareils Admin/IT abonnés, et pour les nouvelles demandes de congé aux appareils Admin abonnés. Les agents et managers reçoivent leurs alertes dans la cloche de l’application lorsqu’elle reste ouverte. Les notifications push ne contiennent aucun nom, motif de congé ni description de ticket.

## Configuration du serveur

1. Exécuter `npm run push:keys` localement. Ne jamais publier la clé privée dans Git.
2. Dans les variables d’environnement du projet Vercel, ajouter :
   - `PUSH_VAPID_PUBLIC_KEY`
   - `PUSH_VAPID_PRIVATE_KEY`
   - `PUSH_VAPID_SUBJECT` (par exemple `mailto:admin@example.com`)
3. Vérifier que `SUPABASE_URL`, `SUPABASE_ANON_KEY` et `SUPABASE_SERVICE_ROLE_KEY` sont configurées pour les fonctions serveur. Les demandes de congé utilisent le rôle Supabase `anon` et restent soumises aux règles RLS existantes.
4. Appliquer [add_push_subscriptions.sql](../scripts/migrations/add_push_subscriptions.sql) au projet Supabase.
5. Déployer l’application en HTTPS. Chaque administrateur et membre IT doit se connecter sur son navigateur/appareil puis activer les notifications dans la cloche.

La table des abonnements n’est pas accessible à `anon` ou `authenticated`; seules les fonctions serveur utilisant la clé `service_role` peuvent la lire ou la modifier. Les mots de passe Admin/IT existants ne sont pas modifiés.

## Compatibilité navigateur

Les notifications nécessitent l’autorisation du navigateur et un service push compatible. Elles peuvent arriver page fermée, selon les paramètres du navigateur et du système d’exploitation. Sur iOS, les notifications push nécessitent une application web installée; cette première version ne fournit pas encore le manifeste et les icônes PWA nécessaires à cette prise en charge.

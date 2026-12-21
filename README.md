# Division Abidjan IV — Portail associatif

Cette version conserve le site d'inscription initial et ajoute une première base opérationnelle pour l'administration associative.

## Contenu du ZIP

- `index.html` : site public et formulaire d'inscription existant, avec suivi d'inscription par référence privée.
- `portail.html` : actualités, activités publiques et documents publics.
- `admin/index.html` : nouvelle interface d'administration avec contrôle des rôles.
- `verify-certificate.html` : vérification publique d'un certificat par code QR.
- `assets/` : styles, scripts et logo séparés du HTML principal.
- `database/01_patch_existing_schema.sql` : correctifs pour la base existante.
- `database/02_association_modules.sql` : tables, RLS, bucket documentaire, certificats, présence, journal et file WhatsApp.
- `database/03_first_super_admin.template.sql` : modèle à compléter après désignation officielle du super administrateur.
- `supabase/functions/send-whatsapp/` : fonction Edge pour traiter la file WhatsApp via un modèle Meta approuvé.

## Prérequis

- Le projet Supabase existant : `bmscifiyotdwzlodppon`.
- La clé `publishable` publique du projet (déjà utilisée par le site).
- Un compte Supabase Auth pour chaque responsable/conseiller autorisé.
- Supabase CLI pour déployer la fonction Edge WhatsApp.
- Un compte WhatsApp Business Platform/Meta si l'envoi automatisé doit être activé.

Aucune clé `service_role`, aucun mot de passe et aucun jeton Meta ne sont intégrés au ZIP.

## Installation de la base — attention aux données existantes

1. Faire une sauvegarde de la base et des fichiers Storage avant toute migration.
2. Si le script SQL initial fourni par le propriétaire n'a jamais été exécuté, corriger d'abord la liste `public.conseillers` : ajouter une virgule entre les deux dernières adresses de la liste. Confirmer si le compte concerné doit réellement être conseiller, car il figure aussi dans la liste des responsables.
3. Si le schéma initial est déjà installé, **ne pas relancer le script initial complet**. Exécuter dans l'éditeur SQL Supabase, dans cet ordre :
   - `database/01_patch_existing_schema.sql`
   - `database/02_association_modules.sql`
4. Ouvrir `database/03_first_super_admin.template.sql`, remplacer l'adresse fictive en `example.invalid` par l'adresse exacte du compte Auth officiellement désigné, puis exécuter le script. Ne pas choisir le super administrateur sans validation du propriétaire.
5. Les utilisateurs déjà présents dans `public.responsables` sont copiés comme `administrator`; les utilisateurs déjà présents dans `public.conseillers` sont copiés comme `counselor`.

Les adresses des scripts sont anonymisées avec le domaine réservé `example.invalid`. Remplacez-les par les adresses Auth autorisées dans votre copie locale avant d'exécuter les blocs concernés, sans republier ces adresses.

Pour donner accès au dépôt des TDR, créer d'abord chaque compte dans Supabase Auth, puis rattacher son compte à sa région dans l'éditeur SQL :

```sql
INSERT INTO public.tdr_comptes_region (user_id, region)
SELECT id, 'Nom de la région'
FROM auth.users
WHERE lower(email) = lower('adresse-05@example.invalid');
```

Le compte régional pourra envoyer un PDF et consulter uniquement ses propres TDR et leurs statuts. Les responsables autorisés examinent les dossiers depuis l'espace responsables du site.

Les migrations sont conçues pour être relancées, mais une sauvegarde préalable reste obligatoire. Ne pas supprimer les anciennes tables.

## Déploiement du site

Déployer le dossier `FORMATION-DIVISION--ABIDJAN-IV-main` sur l'hébergement web en conservant les chemins relatifs. La page d'accueil est `index.html`; le portail public complémentaire est `portail.html`; l'administration se trouve dans `admin/`.

GitHub Pages ne permet pas de définir des en-têtes HTTP personnalisés depuis les fichiers statiques. Le contrôle JavaScript anti-iframe de l'administration est une défense en profondeur; pour une protection garantie contre le clickjacking, utiliser un hébergement ou un proxy qui envoie `Content-Security-Policy: frame-ancestors 'none'` ou `X-Frame-Options: DENY`.

Tester après déploiement :

- `index.html` : formulaire, dépôt de capture, référence de suivi.
- `portail.html` : affichage des contenus publics.
- `admin/` : connexion et droits par rôle.
- `verify-certificate.html?code=...` : vérification d'un certificat réel.

## Premier accès administrateur

Les comptes doivent d'abord exister dans Supabase Authentication. Les rôles sont attribués dans `public.division_roles`. Le super administrateur initial est défini manuellement via le modèle SQL. Une fois ce rôle créé, il peut attribuer les autres rôles depuis l'interface « Rôles & accès » en utilisant l'UUID de l'utilisateur Supabase.

Rôles disponibles :

- `super_admin` : contrôle total des rôles et de la plateforme.
- `administrator` : administration générale, sans gestion des rôles.
- `secretary` : membres, inscriptions, actualités, événements et documents.
- `treasurer` : paiements.
- `training_manager` : formations, présences et certificats.
- `codifor` : examen des TDR régionaux uniquement.
- `counselor` : boîte à idées.
- `member_manager` : gestion des membres.

Les autorisations sont vérifiées par RLS dans Supabase. Le masquage d'un menu dans le navigateur n'est pas la protection principale.

## Notifications WhatsApp

Lorsqu'un responsable fait passer une inscription au statut `confirme` ou `refuse`, un message est ajouté à `public.notifications_queue` par un trigger SQL. L'envoi n'est pas réalisé directement par le navigateur.

Pour activer l'envoi :

1. Configurer WhatsApp Business Platform et faire approuver un modèle de message Meta qui accepte un paramètre de corps `{{1}}`.
2. Déployer la fonction depuis la racine du projet avec Supabase CLI :

   ```bash
   supabase functions deploy send-whatsapp
   ```

3. Définir les secrets dans l'environnement Supabase (ne jamais les mettre dans les fichiers JavaScript) :

   ```bash
   supabase secrets set WHATSAPP_TOKEN="VOTRE_JETON_META"
   supabase secrets set WHATSAPP_PHONE_NUMBER_ID="VOTRE_PHONE_NUMBER_ID"
   supabase secrets set WHATSAPP_TEMPLATE_NAME="division_notification"
   supabase secrets set WHATSAPP_TEMPLATE_LANGUAGE="fr"
   supabase secrets set WHATSAPP_API_VERSION="VERSION_META_ACTUELLEMENT_SUPPORTÉE"
   ```

4. Vérifier que le modèle approuvé correspond bien au nom et à la langue configurés.
5. Depuis l'accueil de l'administration, utiliser « Traiter la file WhatsApp ».

La file est déclenchée par les changements de statut d'inscription. Les rappels automatiques d'événements et les campagnes d'annonces ne sont pas encore programmés. Les règles Meta relatives aux modèles et à la fenêtre de service s'appliquent.

## Paiements

Les paiements restent manuels. Le formulaire recueille le moyen, le montant déclaré et la capture. Un responsable doit confirmer le paiement après vérification effective auprès du trésorier. Une capture téléversée ne vaut pas validation de paiement.

## Certificats

Le module enregistre le certificat, son numéro unique et son code de vérification. Le bouton d'impression ouvre la boîte d'impression du navigateur : choisir « Enregistrer au format PDF » pour produire le PDF. Le QR code ouvre `verify-certificate.html` et vérifie le certificat auprès de la fonction SQL publique.

La décision de délivrer un certificat doit suivre les règles pédagogiques officielles de la division. Le module ne calcule pas encore automatiquement l'éligibilité à partir d'un seuil de présence ou d'une note.

## Limites connues à ce stade

Cette livraison est une base fonctionnelle et une première extension du site, pas une certification de mise en production. Avant ouverture générale, il reste notamment à :

- tester les migrations et les politiques RLS dans le projet Supabase réel;
- désigner le super administrateur et valider chaque attribution de rôle;
- configurer et tester le compte WhatsApp Business ainsi que le modèle Meta;
- définir la politique de conservation des données et les mentions de confidentialité;
- ajouter les workflows de modification détaillée des actualités/événements et la gestion des images d'articles;
- relier les feuilles de présence aux fiches membres/inscriptions et calculer les taux de présence;
- ajouter un espace membre authentifié et le rattachement de chaque compte Auth à une fiche membre active (le champ UUID Auth est prévu dans la gestion des membres);
- ajouter une planification automatique des notifications et des rappels;
- ajouter des tests automatisés et une procédure de sauvegarde/restauration vérifiée.

La limitation anti-double-envoi `localStorage` de l'ancien formulaire reste une mesure de confort côté navigateur et ne constitue pas une protection anti-spam côté serveur. Le dépôt public de justificatifs doit être surveillé et idéalement migré vers une fonction serveur avec limitation de débit.

## Vérifications réalisées sur cette livraison

- Vérification syntaxique Node.js des scripts JavaScript.
- Vérification des identifiants HTML dupliqués.
- Vérification des chemins locaux des fichiers référencés.
- Vérification de la présence des scripts, styles, migrations et fonction Edge.

Les opérations Supabase, le compte WhatsApp et les autorisations du projet distant n'ont pas pu être testés sans accès au projet du propriétaire.

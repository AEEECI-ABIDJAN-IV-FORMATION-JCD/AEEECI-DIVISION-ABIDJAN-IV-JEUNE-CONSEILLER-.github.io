# Plan de recette — Division Abidjan IV

Effectuer ces tests sur un projet Supabase de préproduction ou après sauvegarde complète.

## Site public

1. Ouvrir `index.html` sur HTTPS.
2. Vérifier le chargement des formations et des numéros officiels.
3. Soumettre une inscription de test avec une capture fictive autorisée.
4. Vérifier qu'une référence UUID est affichée et conservée.
5. Tester le suivi avec la référence et le téléphone exacts.
6. Tester un mauvais téléphone : aucune donnée ne doit être retournée.
7. Envoyer une recommandation de test.

## Rôles

1. Se connecter avec un compte `super_admin`.
2. Attribuer un rôle à un compte de test existant.
3. Vérifier que le menu correspond au rôle.
4. Tester directement les opérations non autorisées : elles doivent être refusées par RLS.
5. Vérifier qu'un conseiller ne peut pas consulter les inscriptions ou les justificatifs.

## Paiements

1. Se connecter comme trésorier.
2. Ouvrir le justificatif via son URL signée.
3. Confirmer un paiement de test seulement après vérification.
4. Vérifier `montant_confirme`, `traite_le` et l'entrée dans `notifications_queue`.
5. Refuser un dossier de test et vérifier que le montant confirmé devient zéro.
6. Vérifier qu'un utilisateur sans rôle ne peut pas modifier le statut.

## Modules

- Ajouter une formation, puis vérifier son apparition dans le formulaire public.
- Ajouter un membre et vérifier les restrictions de lecture/écriture.
- Créer une séance et enregistrer présent, absent, excusé et retard.
- Créer un certificat, imprimer en PDF et tester le QR code.
- Publier une actualité et vérifier son affichage sur `portail.html`.
- Créer un événement public et un événement réservé aux membres/responsables.
- Déposer un document public puis un document interne et tester les accès depuis une session anonyme.
- Vérifier les entrées du journal d'activité.

## WhatsApp

1. Utiliser un numéro de test autorisé dans WhatsApp Business Platform.
2. Vérifier l'approbation du modèle Meta et la correspondance du paramètre `{{1}}`.
3. Déployer la fonction Edge et configurer les secrets.
4. Traiter la file depuis l'administration.
5. Vérifier le statut `sent` ou `failed`, le message ID et l'erreur éventuelle.

Ne pas utiliser de vrais paiements ni de vraies données personnelles lors de la recette initiale.

# Les avis Google

Le site affiche les avis de la fiche Google du studio, dans toute section
« Avis clients ». Ils sont lus chez Google au moment où le visiteur approche de
la section : un avis publié ce matin peut donc apparaître dès cet après-midi,
sans que personne ne touche au site.

Tant que la fiche n'est pas connectée — ou si Google ne répond pas — la section
montre les avis saisis à la main dans l'éditeur.

## Connecter la fiche

À faire une fois, avec le compte Google de Kevin.

1. [console.cloud.google.com](https://console.cloud.google.com) : créer un
   projet et y activer la **facturation**. Google demande une carte même pour
   rester dans la part gratuite.
2. **API et services → Bibliothèque** : activer **Places API (New)**. L'ancienne
   « Places API », sans « New », ne convient pas.
3. **API et services → Identifiants → Créer une clef d'API**, puis la
   restreindre à *Places API (New)*. Ne **pas** choisir la restriction « Sites
   web » : c'est le serveur qui utilise la clef, elle serait refusée.
4. Trouver le « Place ID » du studio avec
   [l'outil de Google](https://developers.google.com/maps/documentation/places/web-service/place-id).
   Il commence en général par `ChIJ`. Ce n'est pas le numéro affiché dans la
   fiche d'établissement.
5. BackOffice → **Paramètres → Intégrations → Avis Google → Connecter**.

Le site interroge Google avant d'enregistrer, et montre le nom de la fiche
trouvée : vérifier que c'est bien le studio. Un refus est expliqué en français,
avec le message d'origine en dessous.

## Ce que ça coûte

Google offre mille lectures par mois pour ce type d'appel, puis facture environ
25 $ les mille suivantes (relevé en décembre 2026, à revérifier sur
[sa page de tarifs](https://developers.google.com/maps/billing-and-pricing/pricing)).

Le site s'arrête de lui-même à **900 par mois** (`PLAFOND_MENSUEL`, dans
`lib/avis-google.ts`), puis montre les avis saisis à la main jusqu'au mois
suivant. Le compte s'affiche dans Paramètres → Intégrations. Une visite ne coûte
qu'une lecture, et seulement si le visiteur descend jusqu'aux avis. Les robots
n'en coûtent pas.

Par prudence, poser aussi une alerte de budget dans la console Google.

## Ce que Google impose

| Règle | Conséquence ici |
|---|---|
| Aucun avis ne doit être enregistré ni mis en cache ([conditions EEE, § 3.3.2](https://cloud.google.com/terms/maps-platform/eea)) | Rien en base, rien dans le cache des pages. Le HTML servi ne contient que les avis saisis à la main |
| Cinq avis au plus, choisis et classés par Google | Pas de page « tous les avis » : un lien mène à la fiche |
| Mention « Google Maps », photo, nom et profil de l'auteur, ordre de classement | Affichés autour des avis |

La loi française ajoute la date de publication et l'existence ou non d'un
contrôle des avis (Code de la consommation, D. 111-17) : les deux y sont.

**Aucun filtre par note n'est proposé, et c'est délibéré.** N'afficher que les
bons avis en les présentant comme « les avis Google » tromperait le visiteur. Un
avis sévère s'affiche donc aussi, si Google le transmet.

Les photos des auteurs passent par le serveur du site. Chargées directement,
elles donneraient l'adresse IP de chaque visiteur à Google, ce que la politique
de confidentialité promet de ne pas faire.

**Un point à garder en tête.** Pour un compte facturé en Europe, Google tient
[une liste fermée des usages permis](https://cloud.google.com/terms/maps-platform/eea-places-api-permitted-uses).
Elle autorise à « afficher des informations sur les établissements du client »
sans nommer les avis. Montrer les siens sur son propre site semble y entrer, mais
le texte ne le dit pas noir sur blanc.

## Pour les afficher tous

Il faudrait passer par l'autre API de Google, celle des fiches d'établissement
(*Business Profile API*). Elle donne tous les avis au propriétaire de la fiche et
permet de les conserver trente jours. En échange, Google doit accepter une
demande d'accès, et Kevin autoriser le site depuis son compte. Rien de ce qui est
ici ne serait perdu : l'affichage est le même, seule la source changerait.

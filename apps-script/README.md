# Synchro Google Sheets — Carnet Muscu

Mise en place (5 minutes, une seule fois) :

1. Ouvrir le tableur **CALENDRIER SPORTIF 2027**.
2. Menu **Extensions → Apps Script**.
3. Supprimer le contenu par défaut, puis coller tout le contenu de `apps-script/Code.gs`.
4. Générer un jeton secret et le remplacer dans la ligne `const SYNC_TOKEN = '...'` :

   ```bash
   openssl rand -hex 24
   ```

   (le même jeton sera saisi dans l'app).
5. **Déployer → Nouveau déploiement** :
   - Type : **Application web**
   - Exécuter en tant que : **Moi**
   - Qui a accès : **Tout le monde**
6. Copier l'URL du déploiement (elle se termine par `/exec`).
7. Dans l'app Carnet Muscu : bouton en haut à droite (téléchargement) → **Synchro Google Sheets** → coller l'URL et le jeton → **Enregistrer et synchroniser**.

Le script crée et met à jour uniquement ces onglets :

- `Carnet_Entrées` : une ligne par entrée (mêmes colonnes que l'export Excel de l'ancien artefact)
- `Carnet_Exercices` : catalogue + statistiques par exercice
- `Carnet_Séances` : synthèse par jour (volume, séries, charge max, 1RM max, RIR moyen, exercices)
- `Carnet_Sync` : date/heure de la dernière synchro
- `Garmin_Seances` : séances de musculation récupérées depuis Garmin Connect par le script local `garmin/garmin_sync.py` (voir `garmin/README.md`)
- `Carnet_Analyse` : synthèse croisée Carnet × Garmin — séances par jour (volume, 1RM, RIR, durée/FC/calories Garmin, densité kg/min), synthèse hebdomadaire, progression par exercice, points d'attention (séances Garmin sans carnet, carnet sans Garmin, RIR 0)

> Les dates sont écrites en texte ISO (`AAAA-MM-JJ`) pour éviter tout décalage de fuseau entre Apps Script et le classeur.

> Les onglets `Carnet_*` sont générés par la synchro : ne pas les modifier à la main.
> Les autres onglets du classeur (`Suivi_2027`, `Muscu_2027_V2`, `Journal_Muscu`, etc.) ne sont jamais touchés.

## Comportement de la synchro dans l'app

- À chaque enregistrement/modification/suppression, l'app envoie la **photo complète** des données dès qu'Internet est disponible (hors-ligne : mise en attente, envoi au retour du réseau ou à la réouverture).
- Un **point de couleur** sur le bouton en haut à droite indique l'état : vert = à jour, orange = en attente / hors-ligne / en cours, rouge = erreur.
- Le détail est visible dans **Sauvegarde & export → Synchro Google Sheets** (dernière synchro, erreur éventuelle, bouton « Synchroniser maintenant »).
- **Restaurer depuis le Sheet** (même écran) : remplace les données du téléphone par celles du Sheet (entrées, exercices et séances Garmin) — utile pour un nouveau téléphone. À faire avant toute synchronisation depuis un appareil dont les données sont incomplètes.

## Test rapide

Une fois déployé, ouvrir dans un navigateur :

```
https://script.google.com/macros/s/<ID>/exec?token=<JETON>
```

Doit répondre `{"ok":true,"updatedAt":...,"entries":...}`.

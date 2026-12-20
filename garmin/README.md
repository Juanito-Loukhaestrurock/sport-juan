# Garmin Connect → Google Sheets (`Garmin_Seances`)

Le script local `garmin/garmin_sync.py` récupère tes séances de **musculation**
(`strength_training`) sur Garmin Connect et les envoie dans l'onglet `Garmin_Seances`
du Sheet via le même script Apps Script que la synchro de l'app.

## Prérequis : mettre à jour Apps Script

Comme `apps-script/Code.gs` a évolué (prise en charge de `garmin`), il faut recoller le
contenu de `apps-script/Code.gs` dans le fichier `CarnetMuscu.gs` (en conservant ton
`SYNC_TOKEN`), enregistrer, puis **Déployer → Gérer les déploiements → crayon →
Nouvelle version → Déployer**.

## Installation (une seule fois)

```bash
cd /Users/juanmontenegro/Documents/Sport_Juan
python3 -m venv sources/venv_garmin
sources/venv_garmin/bin/pip install -r garmin/requirements.txt
```

## Premier lancement

```bash
sources/venv_garmin/bin/python garmin/garmin_sync.py
```

Le script demande :
1. l'URL `/exec` du script Apps Script (la même que dans l'app) ;
2. le jeton secret de synchro (le même que dans `Code.gs` et dans l'app) ;
3. l'email et le mot de passe Garmin Connect (le mot de passe n'est pas enregistré) ;
4. le code MFA dans le terminal si la double authentification Garmin est activée.

Ensuite, les jetons de session Garmin sont réutilisés : les lancements suivants ne
redemandent ni email ni mot de passe (sauf expiration). La config de synchro est
enregistrée dans `sources/garmin_sync_config.json` (dossier `sources/` ignoré par Git,
permissions 600).

## Lancements suivants

```bash
sources/venv_garmin/bin/python garmin/garmin_sync.py
```

Options utiles :

```bash
# Voir ce qui serait envoyé, sans écrire dans le Sheet
sources/venv_garmin/bin/python garmin/garmin_sync.py --dry-run

# Ne récupérer que depuis une date donnée
sources/venv_garmin/bin/python garmin/garmin_sync.py --since 2026-10-01
```

## Onglet `Garmin_Seances`

Colonnes : `Date`, `Début`, `Nom`, `Type`, `Durée (min)`, `FC moyenne (bpm)`,
`FC max (bpm)`, `Calories (kcal)`, `Effet aérobie`, `Effet anaérobie`,
`Charge d'entraînement`, `ID activité`.

> Le script remplace le contenu de `Garmin_Seances` à chaque exécution (photo complète
> des séances de musculation depuis `--since`) et recalcule l'onglet croisé `Carnet_Analyse`.
> Ne pas modifier ces onglets à la main.
> Repli si Garmin bloque la connexion : export CSV manuel depuis Garmin Connect.

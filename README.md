# Sport Juan — nutrition & carnet de muscu

Deux applications web statiques (sans build ni dépendance), dans le même dépôt :

- **`index.html`** — « Mon programme nutrition » (voir ci-dessous)
- **`muscu/`** — « Carnet Muscu » (suivi des séances de musculation, PWA hors-ligne)

## Carnet Muscu (`muscu/`)

Carnet de musculation pour le téléphone (Android), installable comme une appli (PWA) et
utilisable **hors-ligne en salle**. Données stockées sur le téléphone (`localStorage`),
export/import JSON et CSV (pour le tableur).

- **5 onglets** : Saisir, Historique, Progression, Exercices, Bilan (volume hebdo sur 8 semaines + croisement Garmin léger)
- Pré-rempli avec l'export de l'ancien artefact Claude : 63 entrées (21/10 → 18/12/2026), 14 exercices
- Formules : charge totale = barre + 2 × charge si « par côté », sinon charge + barre ;
  volume = séries × reps × charge totale ; 1RM estimé = Epley (`charge × (1 + reps/30)`, indicatif > 12 reps)
- Sauvegarde / export (bouton en haut à droite) : JSON complet, CSV entrées, CSV exercices, import JSON
- **Synchro automatique Google Sheets** (onglets `Carnet_Entrées`, `Carnet_Exercices`, `Carnet_Séances`, `Carnet_Sync`) :
  mise en place dans [`apps-script/README.md`](apps-script/README.md) (script `apps-script/Code.gs`)
- **Garmin Connect → `Garmin_Seances`** : script local `garmin/garmin_sync.py`, voir [`garmin/README.md`](garmin/README.md)
- **Dashboard desktop** (`muscu/dashboard/`) : analyse complète sur ordinateur (KPI, volume hebdo + durée Garmin, volume par exercice, progression 1RM, densité par séance, FC vs RIR, tableaux séances/exercices, écarts) — lit les données via l'action `restore` du script Apps Script
  → https://juanito-loukhaestrurock.github.io/sport-juan/muscu/dashboard/

**En ligne (GitHub Pages)** : https://juanito-loukhaestrurock.github.io/sport-juan/muscu/

> Pour activer GitHub Pages si besoin : Settings du dépôt → Pages → Deploy from a branch → `main` / `/ (root)`.
> Pour installer sur Android : ouvrir l'URL dans Chrome → menu ⋮ → « Installer l'application » (ou « Ajouter à l'écran d'accueil »).

**En local** (même serveur que la nutrition) :

```bash
cd /Users/juanmontenegro/Documents/Sport_Juan
python3 -m http.server 8000 --bind 0.0.0.0
```

Puis http://localhost:8000/muscu/ (ou `http://<IP-locale>:8000/muscu/` depuis le téléphone).

---

## Mon programme nutrition (`index.html`)

Application web interactive reprenant le programme nutritionnel « Mon programme nutrition »
(chrononutrition ajustée au vélo et à la muscu, base 62 kg).

## Utilisation

Ouvrez `index.html` dans un navigateur (double-clic), ou servez le dossier :

```bash
python3 -m http.server 8000
```

Puis allez sur http://localhost:8000.

## Depuis un téléphone (n'importe où, via tunnel public)

Un tunnel public est actif (tant que l'ordinateur reste allumé) :

**https://4db5df92c01a1a.app.lhr.life/index.html**

Scannez `qr-code-public.png` ou ouvrez le lien. Fonctionne depuis n'importe quel réseau (Wi-Fi ou 4G).

> Le domaine peut changer si le tunnel est relancé. Pour relancer :
> ```bash
> ssh -o StrictHostKeyChecking=no -R 80:localhost:8000 nokey@localhost.run
> ```

## Depuis un téléphone (même Wi-Fi, local)

Le serveur tourne sur l'ordinateur. Depuis le téléphone connecté au même réseau Wi-Fi :

1. Ouvrez le navigateur du téléphone.
2. Allez sur : **http://10.0.0.55:8000/index.html**
   (remplacez `10.0.0.55` par l'IP locale de l'ordinateur si elle change)
3. Ou scannez le QR code `qr-code.png` présent dans ce dossier.

Pour lancer le serveur :

```bash
cd /Users/juanmontenegro/Documents/Sport_Juan
python3 -m http.server 8000 --bind 0.0.0.0
```

> Le serveur doit rester actif. Si l'IP de l'ordinateur change, régénérez le QR code :
> `curl -s "https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=http%3A%2F%2F<IP>%3A8000%2Findex.html" -o qr-code.png`

- 3 types de journée : CLASSIQUE, SPORT, CLÉ (onglets)
- Détail des repas avec horaires
- Section « Selon l'horaire » (accordéons)
- Tableau « Pendant l'effort » et produits
- Règles fixes, cholestérol, suivi 3-4 semaines
- Bouton d'impression / export PDF

Source : artefact Claude « Mon programme nutrition ».

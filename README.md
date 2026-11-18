# Mon programme nutrition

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

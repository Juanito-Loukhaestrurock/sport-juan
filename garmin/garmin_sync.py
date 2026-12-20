#!/usr/bin/env python3
"""Envoie les séances de musculation Garmin Connect vers l'onglet Garmin_Seances du Sheet.

Premier lancement : demande l'URL + le jeton de synchro (mêmes que dans l'app),
puis l'email / mot de passe Garmin (code MFA si activé). Les jetons de session Garmin
sont ensuite conservés dans sources/garminconnect_tokens (ignoré par Git).
"""

import argparse
import getpass
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ROOT / "sources"
CONFIG_PATH = SOURCES / "garmin_sync_config.json"
TOKENSTORE = SOURCES / "garminconnect_tokens"


def load_sync_config(args):
    url = args.url or os.environ.get("CARNET_SYNC_URL")
    token = args.token or os.environ.get("CARNET_SYNC_TOKEN")
    cfg = {}
    if CONFIG_PATH.exists():
        try:
            cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        except Exception:
            cfg = {}
    if not url:
        url = cfg.get("url", "")
    if not token:
        token = cfg.get("token", "")
    if not url:
        url = input("URL du script Apps Script (…/exec) : ").strip()
    if not token:
        token = getpass.getpass("Jeton secret de synchro : ").strip()
    if not url or not token:
        sys.exit("URL et jeton requis.")
    SOURCES.mkdir(exist_ok=True)
    CONFIG_PATH.write_text(
        json.dumps({"url": url, "token": token}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    try:
        os.chmod(CONFIG_PATH, 0o600)
    except Exception:
        pass
    return url, token


def garmin_login():
    from garminconnect import Garmin

    SOURCES.mkdir(exist_ok=True)

    if TOKENSTORE.exists() and any(TOKENSTORE.iterdir()):
        try:
            client = Garmin()
            client.login(str(TOKENSTORE))
            return client
        except Exception:
            print("Session Garmin expirée — reconnexion nécessaire.")

    email = os.environ.get("GARMIN_EMAIL") or input("Email Garmin Connect : ").strip()
    password = os.environ.get("GARMIN_PASSWORD") or getpass.getpass(
        "Mot de passe Garmin Connect : "
    )
    client = Garmin(email, password)
    try:
        client.login()  # demande le code MFA dans le terminal si activé
    except Exception as exc:
        sys.exit(
            "Connexion Garmin impossible : "
            + str(exc)
            + "\nVérifie l'email, le mot de passe et le code MFA éventuel."
        )
    TOKENSTORE.mkdir(parents=True, exist_ok=True)
    try:
        client.garth.dump(str(TOKENSTORE))
    except Exception as exc:
        print(f"(Jetons de session non sauvegardés : {exc})")
    return client


def get_strength_activities(client, since):
    until = date.today().isoformat()
    acts = client.get_activities_by_date(since, until) or []
    out = []
    for a in acts:
        typ = a.get("activityType") or {}
        key = str(typ.get("typeKey") if isinstance(typ, dict) else typ)
        parent = str(typ.get("parentTypeKey") if isinstance(typ, dict) else "")
        if "strength" not in key and "strength" not in parent:
            continue
        start = str(a.get("startTimeLocal") or a.get("startTimeGMT") or "")
        dur_sec = a.get("duration") or 0
        out.append(
            {
                "date": start[:10],
                "start": start[:19],
                "name": a.get("activityName") or "Musculation",
                "type": key or "strength_training",
                "durationMin": round(float(dur_sec) / 60, 1) if dur_sec else "",
                "avgHR": a.get("averageHR"),
                "maxHR": a.get("maxHR"),
                "calories": a.get("calories"),
                "aerobicTE": a.get("aerobicTrainingEffect", a.get("trainingEffect")),
                "anaerobicTE": a.get("anaerobicTrainingEffect"),
                "trainingLoad": a.get("activityTrainingLoad", a.get("trainingLoad")),
                "activityId": a.get("activityId"),
            }
        )
    out.sort(key=lambda x: (x["date"], str(x["start"])))
    return out


def send(url, token, garmin):
    payload = json.dumps(
        {"token": token, "garmin": garmin}, ensure_ascii=False
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "text/plain;charset=utf-8"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        sys.exit(
            f"Erreur HTTP {exc.code} : "
            + exc.read().decode("utf-8", "replace")[:300]
        )
    except Exception as exc:
        sys.exit(f"Envoi impossible : {exc}")
    try:
        data = json.loads(body)
    except Exception:
        sys.exit(f"Réponse inattendue : {body[:300]}")
    if not data.get("ok"):
        sys.exit(f"Erreur Apps Script : {data.get('error', body[:300])}")
    return data


def main():
    parser = argparse.ArgumentParser(
        description="Synchronise les séances de musculation Garmin Connect vers Google Sheets."
    )
    parser.add_argument(
        "--since",
        default="2024-01-01",
        help="Date de début (AAAA-MM-JJ), défaut 2024-01-01",
    )
    parser.add_argument("--url", help="URL Apps Script (sinon config sources/garmin_sync_config.json)")
    parser.add_argument("--token", help="Jeton de synchro (sinon config)")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Affiche les séances récupérées sans envoyer au Sheet",
    )
    args = parser.parse_args()

    url, token = load_sync_config(args)
    client = garmin_login()
    acts = get_strength_activities(client, args.since)
    print(f"{len(acts)} séance(s) de musculation Garmin depuis {args.since}")
    for a in acts[-5:]:
        print(
            f"  - {a['date']} {str(a['start'])[11:16]} · {a['durationMin']} min · "
            f"FC moy {a['avgHR'] or '—'} · {a['calories'] or '—'} kcal"
        )
    if args.dry_run:
        return
    if not acts:
        print("Rien à envoyer (aucune séance de type musculation trouvée).")
        return
    res = send(url, token, acts)
    print(f"Sheet mis à jour ✓ ({res.get('garmin', len(acts))} séances dans Garmin_Seances)")


if __name__ == "__main__":
    main()

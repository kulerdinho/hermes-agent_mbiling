#!/usr/bin/env bash
# Restauration des sauvegardes Mbiling (1a.8).
#
#   restaurer.sh --essai [ARCHIVE]    test de restauration (minuteur mensuel) : déchiffre l'archive
#                                     complète la plus récente (ou ARCHIVE) dans un dossier jetable,
#                                     vérifie chaque base SQLite et recharge l'export du serveur de
#                                     comptes dans un PostgreSQL jetable, sans réseau. Rien n'est touché.
#   restaurer.sh --confirmer ARCHIVE  vraie restauration, sur une machine où installer.sh a tourné
#                                     (même .env, MÊME MBILING_SAUVEGARDE_CLE) : arrête les services,
#                                     remet les données et les bases, recharge les comptes, relance.
set -euo pipefail

ici="$(cd "$(dirname "$0")" && pwd)"
dossier="$(cd "$ici/.." && pwd)"
set -a
. "$dossier/.env"
set +a
: "${MBILING_DONNEES:?}" "${MBILING_SAUVEGARDES:?}" "${MBILING_SAUVEGARDE_CLE:?}"
outil() { python3 "$ici/outil.py" "$@"; }
compose() { docker compose --project-directory "$dossier" --profile comptes "$@"; }

mode="${1:-}"
archive="${2:-}"
case "$mode" in --essai|--confirmer) ;; *) echo "usage : $0 --essai [ARCHIVE] | --confirmer ARCHIVE" >&2; exit 2 ;; esac
if [ -z "$archive" ]; then
	[ "$mode" = --essai ] || { echo "Indiquez l'archive à restaurer." >&2; exit 2; }
	archive="$(ls -1t "$MBILING_SAUVEGARDES"/mbiling-complete-*.tar.gz.chiffre 2>/dev/null | head -1)"
	[ -n "$archive" ] || { echo "Aucune sauvegarde complète à tester." >&2; exit 1; }
fi

travail="$(mktemp -d "${TMPDIR:-/tmp}/mbiling-restauration-XXXXXX")"
pg=""
nettoyer() { rm -rf "$travail"; [ -z "$pg" ] || docker rm -f "$pg" >/dev/null 2>&1 || true; }
etat="$MBILING_DONNEES/management/sauvegarde-etat.json"
if [ "$mode" = --essai ]; then
	trap 'code=$?; nettoyer; [ $code -eq 0 ] || outil noter "$etat" essai "{\"ok\": false, \"archive\": \"$(basename "$archive")\", \"erreur\": \"échec à la ligne $LINENO (code $code)\"}"' EXIT
else
	trap nettoyer EXIT
fi

# 1. Déchiffrer et ouvrir : une mauvaise clé ou une archive abîmée s'arrête ici.
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:MBILING_SAUVEGARDE_CLE -in "$archive" | tar -xzf - -C "$travail"
echo "Archive ouverte : $(cat "$travail/manifeste.json")"

# 2. Bases SQLite.
outil verifier "$travail/bases"

# 3. Serveur de comptes : export rechargé dans un PostgreSQL jetable (essai) ou dans le vrai.
if [ -f "$travail/comptes.sql.gz" ]; then
	gzip -t "$travail/comptes.sql.gz"
	if [ "$mode" = --essai ]; then
		pg="mbiling-essai-restauration-$$"
		docker run -d --rm --name "$pg" --network none -e POSTGRES_USER=comptes -e POSTGRES_PASSWORD=essai \
			-e POSTGRES_DB=comptes "${MBILING_IMAGE_POSTGRES:?}" >/dev/null
		for _ in $(seq 1 60); do docker exec "$pg" pg_isready -U comptes -d comptes >/dev/null 2>&1 && break; sleep 1; done
		sleep 2
		gunzip -c "$travail/comptes.sql.gz" | docker exec -i "$pg" psql -q -v ON_ERROR_STOP=1 -U comptes -d comptes >/dev/null
		comptes=$(docker exec "$pg" psql -tA -U comptes -d comptes -c \
			"SELECT count(*) FROM user_entity u JOIN realm r ON r.id = u.realm_id WHERE r.name = 'mbiling'")
		echo "Serveur de comptes rechargé : $comptes compte(s) dans le royaume mbiling"
	fi
fi

if [ "$mode" = --essai ]; then
	donnees=$( [ -f "$travail/donnees.tar" ] && tar -tf "$travail/donnees.tar" | wc -l || echo 0)
	bases=$(find "$travail/bases" -type f | wc -l)
	outil noter "$etat" essai "{\"ok\": true, \"archive\": \"$(basename "$archive")\", \"bases\": $bases, \"fichiers\": $donnees, \"comptes\": ${comptes:-0}}"
	echo "Essai de restauration réussi : $bases base(s), $donnees fichier(s), ${comptes:-0} compte(s)."
	exit 0
fi

# Vraie restauration.
[ -f "$travail/donnees.tar" ] || { echo "Ce n'est pas une sauvegarde complète." >&2; exit 1; }
echo "Arrêt des services…"
compose stop
docker ps -q --filter label=mbiling.orchestrateur=1 | xargs -r docker stop >/dev/null
tar -xf "$travail/donnees.tar" -C "$MBILING_DONNEES"
( cd "$travail/bases" && find . -type f ) | while read -r base; do
	rm -f "$MBILING_DONNEES/$base-wal" "$MBILING_DONNEES/$base-shm"
	install -D -m 644 "$travail/bases/$base" "$MBILING_DONNEES/$base"
	chown --reference="$(dirname "$MBILING_DONNEES/$base")" "$MBILING_DONNEES/$base"
done
if [ -f "$travail/comptes.sql.gz" ]; then
	compose up -d comptes-db
	for _ in $(seq 1 60); do compose exec -T comptes-db pg_isready -U comptes -d comptes >/dev/null 2>&1 && break; sleep 1; done
	gunzip -c "$travail/comptes.sql.gz" | compose exec -T comptes-db psql -q -v ON_ERROR_STOP=1 -U comptes -d comptes >/dev/null
fi
echo "Données remises. Relance des services…"
compose up -d
echo "Restauration terminée depuis $(basename "$archive")."

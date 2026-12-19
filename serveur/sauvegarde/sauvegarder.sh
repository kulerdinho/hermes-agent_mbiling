#!/usr/bin/env bash
# Sauvegardes Mbiling (1a.8), lancées par les minuteurs systemd :
#   sauvegarder.sh bases     toutes les heures : les bases (SQLite des services et des cellules,
#                            export du serveur de comptes) ;
#   sauvegarder.sh complete  chaque nuit : toutes les données, plus les bases ci-dessus.
#
# Les bases SQLite sont copiées par l'API de sauvegarde de SQLite (cohérente même en pleine
# écriture) ; le serveur de comptes par pg_dump. Chaque archive est chiffrée (AES-256, clé
# MBILING_SAUVEGARDE_CLE du .env : à garder AUSSI hors du serveur, sans elle rien ne se restaure).
# Durées de conservation : réglées dans Management → Surveillance. État de la dernière sauvegarde :
# écrit pour Management dans <données>/management/sauvegarde-etat.json.
set -euo pipefail

genre="${1:-complete}"
case "$genre" in bases|complete) ;; *) echo "usage : $0 bases|complete" >&2; exit 2 ;; esac

ici="$(cd "$(dirname "$0")" && pwd)"
dossier="$(cd "$ici/.." && pwd)"
set -a
. "$dossier/.env"
set +a
: "${MBILING_DONNEES:?}" "${MBILING_SAUVEGARDES:?}" "${MBILING_SAUVEGARDE_CLE:?généré par installer.sh}"

outil() { python3 "$ici/outil.py" "$@"; }
etat="$MBILING_DONNEES/management/sauvegarde-etat.json"
reglages="$MBILING_DONNEES/management/sauvegarde-reglages.json"
debut=$SECONDS

install -d -m 700 "$MBILING_SAUVEGARDES"
travail="$(mktemp -d "$MBILING_SAUVEGARDES/.travail-XXXXXX")"
echec() {
	outil noter "$etat" "$genre" "{\"ok\": false, \"erreur\": \"$1\"}"
	echo "Sauvegarde $genre en échec : $1" >&2
}
trap 'code=$?; rm -rf "$travail"; [ $code -eq 0 ] || echec "arrêt à la ligne $LINENO (code $code)"' EXIT

# 1. Bases SQLite : copies cohérentes.
outil instantanes "$MBILING_DONNEES" "$travail/bases"

# 2. Serveur de comptes : export cohérent.
if [ "${MBILING_COMPTES:-0}" = "1" ]; then
	docker compose --project-directory "$dossier" --profile comptes exec -T comptes-db \
		pg_dump -U comptes --clean --if-exists comptes | gzip >"$travail/comptes.sql.gz"
fi

# 3. Nuit : tout le reste. Les fichiers des bases (copiées au 1) et les prises réseau sont exclus ;
#    un fichier qui change pendant la lecture (code 1 de tar) n'est pas une erreur ici.
if [ "$genre" = complete ]; then
	code=0
	tar -C "$MBILING_DONNEES" --exclude=./comptes/postgres \
		--exclude='*.db' --exclude='*.db-wal' --exclude='*.db-shm' --exclude='*.db-journal' \
		--exclude='*.sqlite' --exclude='*.sqlite3' --exclude='*.sock' \
		--warning=no-file-changed --warning=no-file-removed --warning=no-file-ignored \
		-cf "$travail/donnees.tar" . || code=$?
	[ $code -le 1 ] || exit $code
fi
printf '{"genre": "%s", "date": "%s", "serveur": "%s"}\n' "$genre" "$(date -u +%FT%TZ)" "$(hostname)" >"$travail/manifeste.json"

# 4. Archive chiffrée, écrite sous un nom temporaire : une archive interrompue n'est jamais prise pour une bonne.
archive="$MBILING_SAUVEGARDES/mbiling-$genre-$(date +%Y%m%d-%H%M%S).tar.gz.chiffre"
tar -C "$travail" -cf - . | gzip -6 | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
	-pass env:MBILING_SAUVEGARDE_CLE -out "$archive.partiel"
chmod 600 "$archive.partiel"
mv "$archive.partiel" "$archive"
taille=$(stat -c %s "$archive")
echo "Sauvegarde $genre : $archive ($(du -h "$archive" | cut -f1), $((SECONDS - debut)) s)"

# 5. Conservation (réglée dans Management), et ménage des archives interrompues.
if [ "$genre" = complete ]; then
	jours="$(outil reglage "$reglages" jours_complete "${MBILING_SAUVEGARDE_JOURS:-14}")"
	find "$MBILING_SAUVEGARDES" -maxdepth 1 -name 'mbiling-complete-*.tar.gz.chiffre' -mtime +"$jours" -delete
	# Formats de la phase 0 (non chiffrés) et archives interrompues : remplacés par celle-ci.
	find "$MBILING_SAUVEGARDES" -maxdepth 1 \( -name 'mbiling-donnees-*.tar.gz*' -o -name 'mbiling-comptes-*.sql.gz*' \) \
		-mtime +"$jours" -delete
	find "$MBILING_SAUVEGARDES" -maxdepth 1 -name 'mbiling-donnees-*.partiel' -delete
else
	heures="$(outil reglage "$reglages" heures_bases 48)"
	find "$MBILING_SAUVEGARDES" -maxdepth 1 -name 'mbiling-bases-*.tar.gz.chiffre' -mmin +$((heures * 60)) -delete
fi
find "$MBILING_SAUVEGARDES" -maxdepth 1 -name '*.partiel' -mmin +180 -delete

outil noter "$etat" "$genre" "{\"ok\": true, \"archive\": \"$(basename "$archive")\", \"octets\": $taille, \"secondes\": $((SECONDS - debut))}"

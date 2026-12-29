#!/usr/bin/env bash
# Prepara una copia independiente de la última revisión MIT de Zoes.
# No instala programas, no ejecuta scripts upstream y no modifica Tkila Dots V1.
set -euo pipefail

readonly upstream='https://github.com/usezoes/zoes.git'
readonly commit='f17a6c9ffd50ee49ac8d196fd05c675e31a850bf'
readonly license_blob='add7dec5c54a287c74b17c7b0f3d0eaf7ab1bfc3'
readonly branch='tkila-dots-v2'

usage() {
  printf '%s\n' 'Uso: bash migration/zoes-mit/bootstrap.sh [directorio-nuevo]' \
    'Crea un repositorio independiente fijado al commit MIT.' \
    'Por defecto: ~/Tkila-Dots-V2' \
    'El destino no puede existir. No instala, compila ni publica nada.'
}
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

if [[ "${1:-}" == --help || "${1:-}" == -h ]]; then
  usage
  exit 0
fi
[[ $# -le 1 ]] || { usage >&2; exit 2; }
command -v git >/dev/null 2>&1 || fail 'Git no está instalado.'
target=${1:-"$HOME/Tkila-Dots-V2"}
[[ -n "$target" ]] || fail 'El destino está vacío.'
case "$target" in /*) ;; *) target="$PWD/$target";; esac
[[ ! -e "$target" && ! -L "$target" ]] || fail "El destino ya existe: $target"
[[ -d "$(dirname "$target")" ]] || fail 'El directorio padre no existe.'
mkdir "$target"
printf 'Preparando %s\n' "$target"

# No descargar main ni tags: se solicita exclusivamente el commit aprobado.
git -C "$target" init -q
git -C "$target" remote add upstream "$upstream"
git -C "$target" remote set-url --push upstream 'NO_PUSH_UPSTREAM'
git -C "$target" fetch --no-tags --depth=1 upstream "$commit"
actual=$(git -C "$target" rev-parse FETCH_HEAD)
[[ "$actual" == "$commit" ]] || fail 'El commit descargado no coincide.'
actual_license=$(git -C "$target" rev-parse "$commit:LICENSE")
[[ "$actual_license" == "$license_blob" ]] || fail 'La licencia no coincide con el archivo MIT verificado.'
git -C "$target" checkout -q -b "$branch" "$commit"

printf '\nBase MIT preparada en: %s\n' "$target"
printf 'Commit: %s\nRama: %s\n' "$commit" "$branch"
printf '%s\n' 'No se ha compilado ni ejecutado el software.' \
  'Revisa LICENSE, TRADEMARKS.md y packages/desktop/THIRD_PARTY.md antes de modificar o distribuir.' \
  'No combines actualizaciones del upstream con esta base sin revisar su licencia y dependencias.'

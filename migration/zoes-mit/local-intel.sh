#!/usr/bin/env bash
# Experimental native Intel build of the pinned MIT snapshot, with Command Line Tools.
# No Xcode.app, no Apple sign-in, no cloud build. Does not delete/reformat any files.
set -euo pipefail

pin=f17a6c9ffd50ee49ac8d196fd05c675e31a850bf
ghostty_pin=c7f68a7f48c6a5b357689eb8c2328bc2dab5d8ed
src="${1:-$HOME/Tkila-Dots-V2}"
mode="${2:---check}"
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

case "$mode" in --check|--build) ;; *) die "Usa --check o --build";; esac
[[ "$(uname -s)" == Darwin && "$(uname -m)" == x86_64 ]] || die 'Este ajuste es sólo para macOS Intel.'
[[ -d "$src/.git" ]] || die "No encuentro el repositorio: $src"
src="$(cd "$src" && pwd)"
git -C "$src" merge-base --is-ancestor "$pin" HEAD || die 'El repositorio no contiene la revisión MIT esperada.'
[[ "$(git -C "$src" hash-object LICENSE)" == add7dec5c54a287c74b17c7b0f3d0eaf7ab1bfc3 ]] || die 'La licencia original no coincide.'
export PATH="$HOME/.local/opt/zig-x86_64-macos-0.17.0:$PATH"
for cmd in go cargo rustc python3 zig swift make git; do
  command -v "$cmd" >/dev/null 2>&1 || die "Falta: $cmd"
done
[[ "$(zig version)" == 0.17.0 ]] || die 'Se necesita Zig 0.17.0.'
xcode-select -p >/dev/null || die 'Faltan las Command Line Tools.'
xcrun --sdk macosx --show-sdk-path >/dev/null || die 'No se encuentra el SDK de macOS.'

# Optional existing volume/directory for caches and Cargo build outputs.
# E.g. TKILA_BUILD_ROOT=/Volumes/DevSSD/TkilaBuild (create that directory first).
if [[ -n "${TKILA_BUILD_ROOT:-}" ]]; then
  [[ -d "$TKILA_BUILD_ROOT" ]] || die 'TKILA_BUILD_ROOT debe existir (comprueba que esté montado el disco).'
  work="$(cd "$TKILA_BUILD_ROOT" && pwd)"
  export CARGO_HOME="$work/cargo-home"
  export CARGO_TARGET_DIR="$work/rust-target"
  export GOCACHE="$work/go-cache"
  export GOMODCACHE="$work/go-mod"
  export ZIG_GLOBAL_CACHE_DIR="$work/zig-global"
  export ZIG_LOCAL_CACHE_DIR="$work/zig-local"
else
  work="$src"
fi
printf '\nEspacio disponible en la fuente y compilación:\n'
df -h "$src" "$work"
free_kb="$(df -Pk "$work" | awk 'NR==2 {print $4}')"
printf '\nDisponible para compilar: %s KiB.\n' "$free_kb"
printf '%s\n' 'El build nativo puede ocupar varios GB. 10 GiB es un umbral preventivo, no una garantía.'
if [[ "$mode" == --check ]]; then
  printf '%s\n' 'Sólo comprobación: no se descargó, modificó ni compiló nada.'
  exit 0
fi
[[ "$free_kb" -ge 10485760 ]] || die 'Espacio insuficiente para empezar con seguridad; usa un disco externo con TKILA_BUILD_ROOT.'

# Prepare all edits before writing. Abort if a file differs from the expected pattern;
# preserve user changes elsewhere. Re-running is idempotent.
python3 - "$src" <<'PY'
from pathlib import Path
import sys
root = Path(sys.argv[1])

cargo_file = root / "packages/desktop/crates/pocket/Cargo.toml"
rust_file = root / "packages/desktop/crates/term/build.rs"
go_file = root / "packages/pocketd/internal/vt/vt.go"

marker = "[target.'cfg(target_os = \"macos\")'.dependencies]"
cargo_change = marker + '\ngpui-fast-apple = { version = "=0.1.24", default-features = false, features = ["runtime_shaders"] }'
old_rust = '        "macos" => (format!("{third_party}/zig-out"), "lib/ghostty-vt.xcframework/macos-arm64_x86_64/libghostty-vt.a"),'
new_rust = '        "macos" if arch == "amd64" => (format!("{third_party}/zig-out-intel"), "lib/libghostty-vt.a"),\n' + old_rust
old_go = '#cgo darwin CFLAGS: -I${SRCDIR}/../../../../third_party/ghostty/zig-out/include\n#cgo darwin LDFLAGS: ${SRCDIR}/../../../../third_party/ghostty/zig-out/lib/ghostty-vt.xcframework/macos-arm64_x86_64/libghostty-vt.a'
new_go = '#cgo darwin,amd64 CFLAGS: -I${SRCDIR}/../../../../third_party/ghostty/zig-out-intel/include\n#cgo darwin,amd64 LDFLAGS: ${SRCDIR}/../../../../third_party/ghostty/zig-out-intel/lib/libghostty-vt.a\n#cgo darwin,arm64 CFLAGS: -I${SRCDIR}/../../../../third_party/ghostty/zig-out/include\n#cgo darwin,arm64 LDFLAGS: ${SRCDIR}/../../../../third_party/ghostty/zig-out/lib/ghostty-vt.xcframework/macos-arm64_x86_64/libghostty-vt.a'

edits = [(cargo_file, marker, cargo_change), (rust_file, old_rust, new_rust), (go_file, old_go, new_go)]
pending = []
for path, old, new in edits:
    s = path.read_text()
    if new in s:
        continue
    if s.count(old) != 1:
        raise SystemExit(f"Patrón inesperado; no se modificó el proyecto: {path}")
    pending.append((path, s.replace(old, new, 1)))
for path, content in pending:
    path.write_text(content)
    print("Ajustado:", path.relative_to(root))
PY

# Build only the terminal library (native Intel, no XCFramework/xcodebuild).
ghostty="$src/third_party/ghostty"
if [[ ! -e "$ghostty" ]]; then
  mkdir -p "$ghostty"
  git -C "$ghostty" init -q
  git -C "$ghostty" remote add origin https://github.com/ghostty-org/ghostty.git
  git -C "$ghostty" fetch --depth=1 --no-tags origin "$ghostty_pin"
  git -C "$ghostty" checkout --detach "$ghostty_pin"
fi
[[ -d "$ghostty/.git" ]] || die 'Ghostty ya existe y no es una copia Git; revísalo.'
[[ "$(git -C "$ghostty" rev-parse HEAD)" == "$ghostty_pin" ]] || die 'Ghostty no está en la revisión esperada.'
native="$ghostty/zig-out-intel"
if [[ ! -f "$native/lib/libghostty-vt.a" || ! -f "$native/include/ghostty/vt.h" ]]; then
  (cd "$ghostty" && zig build -Demit-lib-vt=true -Demit-xcframework=false -Demit-macos-app=false -Dtarget=x86_64-macos -Doptimize=ReleaseFast --prefix "$native")
fi
[[ -f "$native/lib/libghostty-vt.a" && -f "$native/include/ghostty/vt.h" ]] || die 'No se produjeron la librería y headers nativos.'
# Apple lipo treats every argument after -verify_arch as an architecture.
lib="$native/lib/libghostty-vt.a"
archs="$(xcrun lipo "$lib" -archs)" || die "No se pudo leer la arquitectura de $lib."
printf 'Arquitecturas de Ghostty: %s\n' "$archs"
xcrun lipo "$lib" -verify_arch x86_64 || die "Falló la verificación x86_64 de Ghostty (lipo informó: $archs)."
printf '%s\n' 'Ghostty verificado para Intel. Compilando pocketd con Go…'

# Cargo uses Metal runtime shaders instead of calling the Xcode Metal compiler.
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
export CARGO_INCREMENTAL=0
export CARGO_PROFILE_RELEASE_DEBUG=0
export CGO_ENABLED=1
export GOMAXPROCS="${GOMAXPROCS:-2}"
(cd "$src/packages/pocketd" && go build -trimpath -o bin/pocketd ./cmd/pocketd)
printf '%s\n' 'Compilando la aplicación de escritorio con Rust y Swift…'
(cd "$src" && bash scripts/bundle-dev.sh --no-open)

target="${CARGO_TARGET_DIR:-$src/packages/desktop/target}"
app="$target/release/Zoes Dev.app"
[[ -x "$app/Contents/MacOS/pocket-desktop" ]] || die 'No se encontró la aplicación compilada.'
printf '\nCompilación terminada: %s\n' "$app"
printf '%s\n' 'Todavía es el build de desarrollo original. No está renombrado ni verificado en ejecución.'
printf '%s\n' 'Para ejecutar, primero inicia el servicio local del agente (no requiere Xcode):'
printf '  %q daemon install\n' "$src/packages/pocketd/bin/pocketd"
printf '  open %q\n' "$app"

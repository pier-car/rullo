#!/bin/bash
# Prove automatiche. Uso, dalla cartella principale del repository:
#   python3 src/build.py && bash src/test/run.sh            (tutte)
#   bash src/test/run.sh v24test.py hrtest.py               (solo alcune)
# Serve Python 3 con Playwright (pip install playwright) e Node.js.
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
python3 -m http.server 8765 >/dev/null 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null; rm -f "$ROOT/index_t.html"' EXIT
sleep 1
cd "$ROOT/src/test"
TESTS=("$@")
[ ${#TESTS[@]} -eq 0 ] && TESTS=(test_core.js test_report.js bletest.py guidetest.py hrtest.py nocad.py v2test.py fulltest.py v23test.py v24test.py v24ios.py v26report.py v27coach.py v28voce.py v211mini.py v212strava.py v213bday.py v214ftp.py v215ramp.py v216erg.py v217stab.py v219voce.py v219vari.py v220festa.py)
# JOBS=3 bash src/test/run.sh   → tre prove alla volta (più veloce; i risultati escono comunque in ordine)
one() { echo "== $1"; if [[ $1 == *.js ]]; then node "$1" 2>&1 | tail -30; else timeout 240 python3 "$1" 2>&1 | tail -90; fi; }
export -f one
OUT="$(mktemp -d)"
printf '%s\n' "${TESTS[@]}" | xargs -P "${JOBS:-1}" -I{} bash -c 'one "$1" > "$2/$1.out"' _ {} "$OUT"
for t in "${TESTS[@]}"; do cat "$OUT/$t.out"; done
rm -rf "$OUT"

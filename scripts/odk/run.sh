#!/usr/bin/env bash
# Exported XLSForm files, opened by the tools ODK uses (pyxform, then JavaRosa), and their conditions compared with
# the builder's. Needs Node, Java 17 and xls2xform on PATH (pip install -r scripts/odk/requirements.txt).
set -euo pipefail
command -v xls2xform > /dev/null || { echo "xls2xform is not installed: pip install -r scripts/odk/requirements.txt"; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
work=${1:-$(mktemp -d)}
jars=$work/jars
mkdir -p "$jars" "$work/classes"

# pinned by jars.sha256
while read -r path; do
  [ -f "$jars/${path##*/}" ] || curl -fsSL --retry 3 -o "$jars/${path##*/}" "https://repo1.maven.org/maven2/$path"
done < "$here/jars.txt"
(cd "$jars" && sha256sum --quiet -c "$here/jars.sha256")

javac -cp "$jars/*" -d "$work/classes" "$here/Harness.java"
java_run() { java -cp "$jars/*:$work/classes" Harness "$@"; }

node "$here/check.mjs" gen "$work"
refused=0
for xlsx in "$work"/*.xlsx "$work"/samples/*.xlsx; do
  rm -f "${xlsx%.xlsx}.xml"
  xls2xform --skip_validate "$xlsx" "${xlsx%.xlsx}.xml" > "${xlsx%.xlsx}.log" 2>&1 || true
  [ -s "${xlsx%.xlsx}.xml" ] || { refused=1; echo "pyxform refuses $(basename "$xlsx"): $(tail -n 1 "${xlsx%.xlsx}.log")"; }
done
[ "$refused" = 0 ]
node "$here/check.mjs" entries "$work"
java_run load "$work"/*.xml "$work"/samples/*.xml
for name in flat repeating answers counts; do java_run run "$work/$name.xml" "$work/$name.tsv" "$work/$name.jr"; done
node "$here/check.mjs" diff "$work"

node "$here/behaviour.mjs" gen "$work"
for xlsx in "$work"/behaviour/*.xlsx; do
  base=${xlsx%.xlsx}
  xls2xform --skip_validate "$xlsx" "$base.xml" > "$base.log" 2>&1
  java_run values "$base.xml" "$base.tsv" "$base.jr"
done
node "$here/behaviour.mjs" diff "$work"

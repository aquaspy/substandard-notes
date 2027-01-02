#!/usr/bin/env bash
# Cold-start and memory measurement for a Substandard Notes Android build.
#
# Usage:
#   scripts/perf/measure-android.sh --apk path/to/app-prod-release.apk \
#     --runs 5 --out /tmp/opencode/perf/android-kotlin.json
#
# Requires a booted emulator or device visible to adb. Reports am start -W
# TotalTime and dumpsys meminfo TOTAL PSS after a short idle.
#
# The default component is com.substandardnotes/.MainActivity (the Kotlin +
# WebView shell since 0.8); override with --package/--activity for older builds.
set -euo pipefail

APK=""
RUNS=5
PKG="com.substandardnotes"
ACTIVITY=".MainActivity"
OUT=""
ADB="${ADB:-adb}"

while [ $# -gt 0 ]; do
  case "$1" in
    --apk) APK="$2"; shift 2 ;;
    --runs) RUNS="$2"; shift 2 ;;
    --package) PKG="$2"; shift 2 ;;
    --activity) ACTIVITY="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --adb) ADB="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

[ -n "$APK" ] && [ -f "$APK" ] || { echo "usage: $0 --apk <file.apk> [--runs 5] [--out report.json]" >&2; exit 2; }

"$ADB" wait-for-device
"$ADB" install -r "$APK" >/dev/null
"$ADB" shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true

APK_BYTES=$(stat -c %s "$APK")
DEVICE=$("$ADB" shell getprop ro.product.model | tr -d '\r')
SDK=$("$ADB" shell getprop ro.build.version.sdk | tr -d '\r')

TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT

# NOTE: $TMP holds ONLY data rows (one per run); the header below goes to
# stderr. Every awk filter must therefore cover ALL rows — the Phase 0 version
# used NR>1 filters that silently dropped run 1 from every summary statistic.
echo "run\tstartup_ms\twait_ms\tpss_kb" >&2

for i in $(seq 1 "$RUNS"); do
  "$ADB" shell am force-stop "$PKG"
  sleep 3
  START=$("$ADB" shell am start -W -n "$PKG/$ACTIVITY" | tr -d '\r')
  TOTAL=$(printf '%s\n' "$START" | awk -F': ' '/^TotalTime:/{print $2; exit}')
  WAIT=$(printf '%s\n' "$START" | awk -F': ' '/^WaitTime:/{print $2; exit}')
  sleep 10
  PSS=$("$ADB" shell dumpsys meminfo "$PKG" | awk '/TOTAL PSS:/{print $3; exit}')
  echo "$i\t${TOTAL:-}\t${WAIT:-}\t${PSS:-}" >&2
  printf '%s\t%s\t%s\t%s\n' "$i" "${TOTAL:-0}" "${WAIT:-0}" "${PSS:-0}" >> "$TMP"
done

# Prints "median mean min max" for the numbers on stdin (one per line).
stats() {
  sort -n | awk '{a[NR]=$1; s+=$1}
    END {
      if (NR==0) { print "0 0 0 0"; exit }
      if (NR%2) median=a[(NR+1)/2]; else median=(a[NR/2]+a[NR/2+1])/2
      printf "%s %.1f %s %s\n", median, s/NR, a[1], a[NR]
    }'
}

read -r S_MED S_MEAN S_MIN S_MAX <<< "$(awk -F'\t' '{print $2}' "$TMP" | stats)"
read -r P_MED P_MEAN P_MIN P_MAX <<< "$(awk -F'\t' '{print $4}' "$TMP" | stats)"

if [ -n "$OUT" ]; then
  mkdir -p "$(dirname "$OUT")"
  {
    printf '{\n'
    printf '  "apk": "%s",\n' "$APK"
    printf '  "apkBytes": %s,\n' "$APK_BYTES"
    printf '  "package": "%s",\n' "$PKG"
    printf '  "activity": "%s/%s",\n' "$PKG" "$ACTIVITY"
    printf '  "device": "%s",\n' "$DEVICE"
    printf '  "sdk": "%s",\n' "$SDK"
    printf '  "summary": {"runs": %d, "startupMs": {"median": %s, "mean": %s, "min": %s, "max": %s}, "pssKb": {"median": %s, "mean": %s, "min": %s, "max": %s}},\n' \
      "$RUNS" "$S_MED" "$S_MEAN" "$S_MIN" "$S_MAX" "$P_MED" "$P_MEAN" "$P_MIN" "$P_MAX"
    printf '  "samples": [\n'
    awk -F'\t' '{printf "%s    {\"run\":%d,\"startupMs\":%d,\"waitMs\":%d,\"pssKb\":%d}", (NR>1?",\n":""), $1, $2, $3, $4}' "$TMP"
    printf '\n  ]\n'
    printf '}\n'
  } > "$OUT"
  echo "wrote $OUT" >&2
fi

printf '{"runs":%d,"startupMs":{"median":%s,"mean":%s,"min":%s,"max":%s},"pssKb":{"median":%s,"mean":%s,"min":%s,"max":%s}}\n' \
  "$RUNS" "$S_MED" "$S_MEAN" "$S_MIN" "$S_MAX" "$P_MED" "$P_MEAN" "$P_MIN" "$P_MAX"

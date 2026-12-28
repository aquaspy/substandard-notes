#!/usr/bin/env bash
# Cold-start and memory measurement for a Substandard Notes Android build.
#
# Usage:
#   scripts/perf/measure-android.sh --apk path/to/app-prod-debug.apk \
#     --runs 5 --out /tmp/opencode/perf/android-baseline.json
#
# Requires a booted emulator or device visible to adb. Reports am start -W
# TotalTime and dumpsys meminfo TOTAL PSS after a short idle.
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

echo "run	startup_ms	wait_ms	pss_kb" >&2

for i in $(seq 1 "$RUNS"); do
  "$ADB" shell am force-stop "$PKG"
  sleep 3
  START=$("$ADB" shell am start -W -n "$PKG/$ACTIVITY" | tr -d '\r')
  TOTAL=$(printf '%s\n' "$START" | awk -F': ' '/^TotalTime:/{print $2; exit}')
  WAIT=$(printf '%s\n' "$START" | awk -F': ' '/^WaitTime:/{print $2; exit}')
  sleep 10
  PSS=$("$ADB" shell dumpsys meminfo "$PKG" | awk '/TOTAL PSS:/{print $3; exit}')
  echo "$i	${TOTAL:-}	${WAIT:-}	${PSS:-}" >&2
  printf '%s\t%s\t%s\t%s\n' "$i" "${TOTAL:-0}" "${WAIT:-0}" "${PSS:-0}" >> "$TMP"
done

MEDIAN=$(awk -F'\t' 'NR>1{print $2}' "$TMP" | sort -n | awk '{a[NR]=$1} END {if (NR==0) print 0; else if (NR%2) print a[(NR+1)/2]; else printf "%.1f", (a[NR/2]+a[NR/2+1])/2}')
MIN=$(awk -F'\t' 'NR>1{if(min==""||$2<min)min=$2} END{print min+0}' "$TMP")
MAX=$(awk -F'\t' 'NR>1{if($2>max)max=$2} END{print max+0}' "$TMP")
PSS_MEAN=$(awk -F'\t' 'NR>1{n++; s+=$4} END{if(n)printf "%.0f", s/n; else print 0}' "$TMP")

if [ -n "$OUT" ]; then
  mkdir -p "$(dirname "$OUT")"
  {
    printf '{\n'
    printf '  "apk": "%s",\n' "$APK"
    printf '  "apkBytes": %s,\n' "$APK_BYTES"
    printf '  "package": "%s",\n' "$PKG"
    printf '  "device": "%s",\n' "$DEVICE"
    printf '  "sdk": "%s",\n' "$SDK"
    printf '  "summary": {"runs": %d, "startupMs": {"median": %s, "min": %s, "max": %s}, "pssKb": {"mean": %s}},\n' \
      "$RUNS" "$MEDIAN" "$MIN" "$MAX" "$PSS_MEAN"
    printf '  "samples": [\n'
    awk -F'\t' 'NR>1{printf "%s    {\"run\":%d,\"startupMs\":%d,\"waitMs\":%d,\"pssKb\":%d}", (NR>2?",\n":""), $1, $2, $3, $4}' "$TMP"
    printf '\n  ]\n'
    printf '}\n'
  } > "$OUT"
  echo "wrote $OUT" >&2
fi

printf '{"runs":%d,"startupMs":{"median":%s,"min":%s,"max":%s},"pssKb":{"mean":%s}}\n' \
  "$RUNS" "$MEDIAN" "$MIN" "$MAX" "$PSS_MEAN"

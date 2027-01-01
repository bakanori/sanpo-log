#!/bin/bash
# SANPO LOG — iPhone check on GitHub's Mac (.github/workflows/iphone.yml): iOS Safari in the iPhone simulator,
# a small, a standard and a large iPhone. Photos, notes and a short log for each go to $OUT (then to the branch iphone-check).
set -u
cd "$(dirname "$0")"
OUT="${OUT:-$PWD/out}"; SITE="${SITE:-https://bakanori.github.io/sanpo-log/}"
mkdir -p "$OUT"; : > "$OUT/summary.txt"
xcodebuild -version | tee "$OUT/xcode.txt"
xcodegen generate --quiet || { echo "xcodegen failed" | tee -a "$OUT/summary.txt"; exit 1; }

# the newest iOS, and the three iPhones it has (small · standard · large)
python3 - > "$OUT/devices.txt" <<'PY'
import json, subprocess
rts = json.loads(subprocess.check_output(['xcrun', 'simctl', 'list', 'runtimes', '-j']))['runtimes']
ios = sorted([r for r in rts if r.get('platform') == 'iOS' and r.get('isAvailable')], key=lambda r: [int(x) for x in r['version'].split('.')])
rt = ios[-1]; have = {t['name']: t['identifier'] for t in rt.get('supportedDeviceTypes', [])}
for tag, names in [('small', ['iPhone SE (3rd generation)', 'iPhone 16e', 'iPhone 13 mini', 'iPhone 12 mini']),
                   ('standard', ['iPhone 17', 'iPhone 16', 'iPhone 15']),
                   ('large', ['iPhone 17 Pro Max', 'iPhone 16 Pro Max', 'iPhone 15 Pro Max'])]:
    n = next((x for x in names if x in have), None)
    if n: print(tag, rt['identifier'], have[n], 'iOS' + rt['version'], n.replace(' ', '_'))
PY
cat "$OUT/devices.txt"

xcodebuild build-for-testing -project Check.xcodeproj -scheme IPhoneCheck -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$PWD/dd" > "$OUT/build.log" 2>&1 < /dev/null || { tail -40 "$OUT/build.log"; echo "build failed" | tee -a "$OUT/summary.txt"; exit 1; }

# a fresh iPhone: booted, Safari may use the location, standing at 吾妻橋, Safari warmed up once (a cold one can be too slow)
fresh() {
  UDID=$(xcrun simctl create "check-$TAG" "$TYPE" "$RT" < /dev/null)
  xcrun simctl boot "$UDID" < /dev/null; xcrun simctl bootstatus "$UDID" -b > /dev/null < /dev/null
  xcrun simctl privacy "$UDID" grant location com.apple.mobilesafari < /dev/null || true
  xcrun simctl location "$UDID" set 35.7105,139.8075 < /dev/null || true
  xcrun simctl launch "$UDID" com.apple.mobilesafari > /dev/null 2>&1 < /dev/null; sleep 8
  xcrun simctl terminate "$UDID" com.apple.mobilesafari > /dev/null 2>&1 < /dev/null; sleep 2
}
gone() { xcrun simctl shutdown "$UDID" < /dev/null; xcrun simctl delete "$UDID" < /dev/null; }

FAIL=0
while read -r TAG RT TYPE OS NAME; do
  echo "::group::$TAG — ${NAME//_/ } ($OS)"
  RC=1; TRY=0
  while [ $RC -ne 0 ] && [ $TRY -lt 2 ]; do   # the simulator is sometimes slow: one more try on a fresh iPhone before saying it failed
    TRY=$((TRY + 1)); fresh
    rm -rf "$OUT/$TAG" "$PWD/res-$TAG.xcresult"; mkdir -p "$OUT/$TAG"; echo "${NAME//_/ } ($OS)" > "$OUT/$TAG/device.txt"
    TEST_RUNNER_SHOTS="$OUT/$TAG" TEST_RUNNER_SITE="$SITE" xcodebuild test-without-building -project Check.xcodeproj -scheme IPhoneCheck \
      -destination "id=$UDID" -derivedDataPath "$PWD/dd" -retry-tests-on-failure -test-iterations 3 -resultBundlePath "$PWD/res-$TAG.xcresult" > "$OUT/$TAG/test.log" 2>&1 < /dev/null
    RC=$?
    grep -E "CHECK |error:|Test Case .*(passed|failed)|XCTAssert|failed -" "$OUT/$TAG/test.log" | grep -v "^\s*$" | head -60
    if [ $RC -ne 0 ] && [ $TRY -lt 2 ]; then
      cp "$OUT/$TAG/notes.txt" "$OUT/$TAG-try1-notes.txt" 2>/dev/null
      # v2.38.3: why it stopped — the lines that say so, and the end of the log (the log itself goes with the fresh iPhone)
      grep -nE "error|Error|[Ff]ailed|XCTAssert|Timed out|crash|Lost connection|interrupt|Restarting" "$OUT/$TAG/test.log" | tail -60 > "$OUT/$TAG-try1-why.txt"
      tail -120 "$OUT/$TAG/test.log" > "$OUT/$TAG-try1-tail.txt"
      for f in "$OUT/$TAG"/*.txt; do case "$(basename "$f")" in notes.txt|device.txt|home-tries.txt|safari-done.txt) ;; *) cp "$f" "$OUT/$TAG-try1-$(basename "$f")";; esac; done   # what was on the screen when a button was not found
      echo "(once more, on a fresh iPhone)"
    fi
    gone
  done
  H=$(cat "$OUT/$TAG/home-tries.txt" 2>/dev/null || echo 1)
  if [ $RC -eq 0 ]; then echo "ok      $TAG — ${NAME//_/ } ($OS)$([ $TRY -gt 1 ] && echo ' — on the 2nd try')$([ "$H" -gt 1 ] && echo " — the home screen on its go $H")" >> "$OUT/summary.txt"; else echo "FAILED  $TAG — ${NAME//_/ } ($OS)" >> "$OUT/summary.txt"; FAIL=1; fi
  echo "::endgroup::"
done < "$OUT/devices.txt"
[ -s "$OUT/devices.txt" ] || { echo "no iPhone simulator found" | tee -a "$OUT/summary.txt"; FAIL=1; }
cat "$OUT/summary.txt"
exit $FAIL

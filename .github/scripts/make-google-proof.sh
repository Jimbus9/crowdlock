#!/usr/bin/env bash
# Makes the empty app Google asks for as proof that we hold the Crowdlock app's
# signing key. Used by .github/workflows/google-proof.yml, which signs it.
#
#     bash .github/scripts/make-google-proof.sh SNIPPET OUT.apk
#     bash .github/scripts/make-google-proof.sh --check SNIPPET FILE.apk
#
# It holds the real app's package name and Google's snippet, in
# assets/adi-registration.properties, and nothing else: no code, no permissions.
# It asks for a library no phone has, so a phone should refuse to install it:
# it has the real app's name and signature, and must never replace that app.
#
# --check fails unless FILE.apk is exactly that. Uses only Android's own tools.

set -euo pipefail
export LC_ALL=C
package="io.github.jimbus9.crowdlock.mainnet"
entry="assets/adi-registration.properties"

mode=make
if [ "${1:-}" = "--check" ]; then mode=check; shift; fi
snippet="${1:?the snippet from the Android Developer Console}"
apk="${2:?the APK file}"
[[ "$snippet" =~ ^[A-Z0-9]{20,64}$ ]] || { echo "That doesn't look like Google's snippet (capital letters and digits only)."; exit 1; }

if [ -n "${ANDROID_HOME:-}" ]; then
  PATH="$ANDROID_HOME/build-tools/$(ls "$ANDROID_HOME/build-tools" | sort -V | tail -1):$PATH"
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ "$mode" = make ]; then
  sdk="${ANDROID_HOME:-/usr/lib/android-sdk}/platforms"
  platform="$sdk/$(ls "$sdk" | grep -E '^android-[0-9]+$' | sort -V | tail -1)/android.jar"
  mkdir -p "$work/assets"
  printf '%s' "$snippet" > "$work/$entry"
  cat > "$work/AndroidManifest.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="$package">
    <application android:label="Crowdlock proof for Google" android:hasCode="false" android:allowBackup="false">
        <uses-library android:name="$package.not_for_installing" android:required="true" />
    </application>
</manifest>
XML
  aapt2 link -I "$platform" --manifest "$work/AndroidManifest.xml" -A "$work/assets" \
    --min-sdk-version 24 --target-sdk-version 35 --version-code 1 --version-name 1.0.0 \
    -o "$work/raw.apk"
  zipalign -f 4 "$work/raw.apk" "$apk"
fi

# What is in it, whoever made it.
extra="$(unzip -Z1 "$apk" | grep -vxE "AndroidManifest\.xml|resources\.arsc|$entry|META-INF/[A-Za-z0-9_.-]+" || true)"
[ -z "$extra" ] || { echo "It holds something it shouldn't: $extra"; exit 1; }
[ "$(unzip -p "$apk" "$entry")" = "$snippet" ] || { echo "Google's snippet isn't in it."; exit 1; }
aapt2 dump badging "$apk" > "$work/badging"
grep -q "^package: name='$package' " "$work/badging" || { echo "Wrong package name."; exit 1; }
grep -q "^uses-library:'$package.not_for_installing'" "$work/badging" || { echo "It could be installed."; exit 1; }
if grep -q "^uses-permission" "$work/badging"; then echo "It asks for permissions."; exit 1; fi
echo "OK: $package, Google's snippet, and nothing else."

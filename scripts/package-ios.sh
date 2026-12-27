#!/bin/bash
set -euo pipefail

# Run after npm ci and npm run ios:sync from the project root.
derived=${1:?Specify an Xcode build directory}
out=${2:?Specify an output directory for the simulator ZIP}
version=$(node -p 'require("./package.json").version')
marketing=${version%%-*}
build=$(awk '$1 == "versionCode" {print $2; exit}' android/app/build.gradle)
android_version=$(awk -F'"' '/^[[:space:]]*versionName "/ {print $2; exit}' android/app/build.gradle)
[[ "$version" == "$android_version" && "$marketing" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$build" =~ ^[1-9][0-9]*$ ]] || {
    echo "Check the package version and the Android version name and code." >&2
    exit 1
}
mkdir -p "$out"
options=(-project ios/App/App.xcodeproj -scheme App -configuration Release
    -derivedDataPath "$derived" -clonedSourcePackagesDirPath "${BUSVISION_SWIFT_PACKAGES:-$derived/SourcePackages}"
    -onlyUsePackageVersionsFromResolvedFile CODE_SIGNING_ALLOWED=NO
    "MARKETING_VERSION=$marketing" "CURRENT_PROJECT_VERSION=$build")

for sdk in iphoneos iphonesimulator; do
    destination="generic/platform=iOS"
    [[ "$sdk" != iphonesimulator ]] || destination="generic/platform=iOS Simulator"
    xcodebuild "${options[@]}" -sdk "$sdk" -destination "$destination" build
    app="$derived/Build/Products/Release-$sdk/App.app"
    [[ "$(plutil -extract CFBundleVersion raw "$app/Info.plist")" == "$build" ]]
    [[ "$(plutil -extract CFBundleShortVersionString raw "$app/Info.plist")" == "$marketing" ]]
    [[ -s "$app/public/index.html" && -s "$app/public/models/bus/model.json" ]]
    test -d "$app/YOLOXS.mlmodelc"
    node -e 'const fs = require("node:fs"), path = require("node:path"), dir = process.argv[1];
        const {weightsManifest} = JSON.parse(fs.readFileSync(path.join(dir, "model.json")));
        for (const shard of weightsManifest.flatMap(group => group.paths))
            if (!fs.statSync(path.join(dir, shard)).size) throw Error("Empty model shard: " + shard);' "$app/public/models/bus"
done

archive="$out/BusVision-iOS-$version-Simulator.zip"
ditto -c -k --norsrc --keepParent "$derived/Build/Products/Release-iphonesimulator/App.app" "$archive"
unzip -tq "$archive"
shasum -a 256 "$archive"

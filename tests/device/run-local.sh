#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
AVD_NAME="${AVD_NAME:-mool-test}"
RELAY_PORT="${MOCK_RELAY_PORT:-8787}"
APK_PATH="${APK_PATH:-$ROOT_DIR/app/android/app/build/outputs/apk/release/app-release.apk}"

for cmd in adb maestro node; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Missing required tool: $cmd" >&2
    exit 1
  fi
done

RELAY_PID=""
EMU_PID=""
cleanup() {
  if [[ -n "$RELAY_PID" ]]; then
    kill "$RELAY_PID" 2>/dev/null || true
  fi
  if [[ -n "$EMU_PID" ]]; then
    adb emu kill 2>/dev/null || kill "$EMU_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT

mkdir -p "$ROOT_DIR/artifacts/device-tests"

echo "Starting mock relay on port $RELAY_PORT..."
MOCK_RELAY_PORT="$RELAY_PORT" node "$ROOT_DIR/tests/device/mock-relay.mjs" &
RELAY_PID=$!

if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  echo "Building Android release APK with EXPO_PUBLIC_RELAY_URL=http://10.0.2.2:$RELAY_PORT..."
  (
    cd "$ROOT_DIR/app"
    export EXPO_PUBLIC_RELAY_URL="http://10.0.2.2:$RELAY_PORT"
    export EXPO_PUBLIC_ENABLE_TEST_ROUTES="1"
    npx expo prebuild --platform android --no-install
    cd android
    ./gradlew assembleRelease --no-daemon --build-cache
  )
fi

if [[ ! -f "$APK_PATH" ]]; then
  echo "Release APK not found at $APK_PATH" >&2
  exit 1
fi

if ! adb get-state >/dev/null 2>&1; then
  if ! command -v emulator >/dev/null 2>&1; then
    echo "No connected device and 'emulator' command not found." >&2
    exit 1
  fi
  if [[ ! -r /dev/kvm || ! -w /dev/kvm ]]; then
    echo "/dev/kvm is not readable/writable by $(id -un); hardware acceleration is required." >&2
    exit 1
  fi
  echo "Booting headless AVD $AVD_NAME..."
  emulator -avd "$AVD_NAME" -no-snapshot-save -no-window -gpu swiftshader_indirect -noaudio -no-boot-anim &
  EMU_PID=$!
  adb wait-for-device
  until [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]]; do
    sleep 2
  done
fi

adb shell settings put secure show_ime_with_hard_keyboard 1
adb shell settings put global hide_error_dialogs 1
adb shell settings put secure anr_show_background 0
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1 || true
adb install -r "$APK_PATH"
(cd "$ROOT_DIR" && node tests/device/run-flows.mjs)

#!/usr/bin/env bash
# iOS walkthrough on the iPhone simulator, made from smoke.sh (Smoke test on an emulator: camera, one developed photo saved to the gallery, roll, settings.)
# Run by .github/workflows/ios-sim.yml: SMOKE_HEAD=ios-head.sh scripts/smoke/ios-smoke.sh <App.app> <out>
PKG=com.anuragstpl.grain
source "$(dirname "$0")/ios-head.sh"
HERE="$(cd "$(dirname "$0")" && pwd)"
shot 01-camera
connect
js "JSON.stringify({banner: getComputedStyle(document.documentElement).getPropertyValue('--banner'), top: getComputedStyle(document.documentElement).getPropertyValue('--top'), lcd: document.querySelector('.lcd').innerText, video: [document.getElementById('video').videoWidth, document.getElementById('video').videoHeight], gl: [document.getElementById('gl').width, document.getElementById('gl').height], camMsg: document.getElementById('cam-message').hidden ? '' : document.getElementById('cam-message-text').innerText})"
shot 02-before-shot
js "document.getElementById('shutter').click(), 'clicked'"
sleep 12
js "JSON.stringify({toast: document.getElementById('toast').innerText, thumb: document.getElementById('last-thumb-img').hidden ? 'none' : 'shown'})"
shot 03-after-shot
adb shell content query --uri content://media/external/images/media --projection _display_name:relative_path:_size:width:height > "$OUT/media.txt" 2>&1 || true
cat "$OUT/media.txt"
F=$(adb shell ls /sdcard/DCIM/Grain/ 2>/dev/null | head -5 | tr -d '\r'); echo "files: $F"
adb shell 'for f in /sdcard/DCIM/Grain/*.jpg; do echo $f; done' | tr -d '\r' | head -1 > "$OUT/first.txt"
P=$(cat "$OUT/first.txt"); [ -n "$P" ] && adb pull "$P" "$OUT/saved-photo.jpg"
js "document.querySelector('[data-id=cine800t]').click(), document.getElementById('q-frame').click(), document.getElementById('q-frame').click(), 'film strip + cine'"; sleep 3; shot 04-cine
js "document.getElementById('shutter').click(), 'clicked'"; sleep 12; shot 05-after-second
js "document.getElementById('last-thumb').click(), 'roll'"; sleep 3; shot 06-roll
js "document.querySelector('.cell').click(), 'photo'"; sleep 3; shot 07-photo
js "history.back(), history.back(), 'camera'"; sleep 4
js "document.getElementById('btn-settings').click(), 'settings'"; sleep 2; shot 08-settings
finish

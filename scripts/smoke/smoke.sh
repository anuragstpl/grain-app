#!/usr/bin/env bash
# Smoke test on an emulator: camera, one developed photo saved to the gallery, roll, settings.
set -u
APK="$1"; OUT="${2:-smoke-out}"
PKG=com.anuragstpl.grain
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"
shot() { adb exec-out screencap -p > "$OUT/$1.png"; }
js() { python3 "$HERE/cdp.py" "$1" | tee -a "$OUT/js.log"; }
calm() {
  for _ in 1 2 3; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1
    if grep -q "isn't responding" "$OUT/ui.xml" 2>/dev/null; then
      xy=$(python3 -c "
import re,sys,xml.etree.ElementTree as E
for n in E.parse('$OUT/ui.xml').getroot().iter('node'):
  if n.get('text')=='Wait':
    a=list(map(int,re.findall(r'\d+',n.get('bounds'))));print((a[0]+a[2])//2,(a[1]+a[3])//2);break")
      [ -n "$xy" ] && adb shell input tap $xy; sleep 2
    else return 0; fi
  done
}
adb shell settings put global hide_error_dialogs 1   # no "isn't responding" dialogs over the test
adb shell settings put system screen_off_timeout 600000
adb shell svc power stayon true
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard || true
adb install -r -g "$APK"
sleep 45; calm
adb shell input keyevent KEYCODE_HOME; sleep 2; calm
adb shell am start -W -n "$PKG/.MainActivity"
sleep 12; calm; sleep 5; shot 01-camera
PID=$(adb shell pidof "$PKG" | tr -d '\r')
SOCK=$(adb shell cat /proc/net/unix | grep -o "webview_devtools_remote_$PID" | head -1)
echo "pid=$PID sock=$SOCK"
adb forward tcp:9222 "localabstract:$SOCK"
sleep 2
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
adb logcat -d | grep -iE "grain|mobilekit|chromium|AndroidRuntime|Tauri" | tail -300 > "$OUT/logcat.txt" 2>/dev/null || true
ls -la "$OUT"

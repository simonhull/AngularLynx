#!/bin/bash
# Usage: protocol.sh <label>
ADB=adb; D=${ANDROID_SERIAL:?set ANDROID_SERIAL to the phone's serial}
S=${OUT_DIR:-.}
L=$1; DISP=${DISPLAY_ID:?set DISPLAY_ID to the display to capture}; PKG=dev.angularlynx.examples.nativeplugin
a() { $ADB -s $D "$@"; }
count() { a logcat -d | grep -c "FIX1052 $1"; }
shot() { a exec-out screencap -d $DISP -p > $S/fix1052-$L-$1.png; }
pagelist() {
  a logcat -c
  for i in $(seq 5); do
    a shell input swipe 539 1550 539 1470 200; sleep 0.6
    a shell input swipe 539 1550 539 1630 200; sleep 0.6
  done
  sleep 1; echo "$L page list, $1: 80px drags gave $(count page-row-tap) page row taps of 10 drags"
  a logcat -c; for i in $(seq 5); do a shell input tap 539 1550; sleep 0.5; done; sleep 1
  echo "$L page list, $1: plain taps $(count page-row-tap) of 5"
}
a shell am force-stop $PKG; sleep 1
a shell am start -W -n $PKG/dev.angularlynx.shell.MainActivity >/dev/null; sleep 3
a logcat -c; a shell input tap 539 930; sleep 1; echo "$L page taps before sheet: $(count page-tap) of 1"
pagelist "before the sheet"
a shell input tap 539 1167; sleep 2; shot sheet-open
a logcat -c; for i in $(seq 10); do a shell input tap 539 1700; sleep 0.5; done; sleep 1
echo "$L plain row taps: $(count row-tap) of 10"
for d in 60 80 100 120; do
  a logcat -c
  for i in $(seq 5); do
    a shell input swipe 539 1850 539 $((1850-d)) 200; sleep 0.6
    a shell input swipe 539 1850 539 $((1850+d)) 200; sleep 0.6
  done
  sleep 1; echo "$L drags of ${d}px: $(count row-tap) row taps of 10 drags"
done
a shell input swipe 539 2000 539 1600 300; sleep 1; shot after-scroll
a logcat -c; a shell input tap 539 2313; sleep 2; shot closed
for i in $(seq 5); do a shell input tap 539 930; sleep 0.5; done; sleep 1
echo "$L page taps after Close: $(count page-tap) of 5"
pagelist "after the sheet closed"
a shell input tap 539 1167; sleep 2
a logcat -c; a shell input tap 539 930; sleep 2; shot page-tap-while-open
echo "$L page tap while the sheet is open: $(count page-tap) page taps, $(count row-tap) row taps"
a logcat -c; a shell input tap 539 930; sleep 1; echo "$L page taps after the scrim closed it: $(count page-tap) of 1"

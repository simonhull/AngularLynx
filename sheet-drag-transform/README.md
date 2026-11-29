# A bottom sheet's drag laid out once, moved by its transform

The probe app's sheet alternated the two ways to drag, drag by drag, in one build: `height` (the height follows the finger, as before) and `transform` (laid out once, the transform follows the finger).

- `ios-sim-sheet-ab-{1,2,3}-cpu.txt`: iOS Simulator, Instruments' Time Profiler. CPU per thread in the 600 ms after each drag up starts, per run (the script calls each drag a swipe). `Main Thread` is the UI thread, `Lynx_TASM` the engine thread.
- `emu-drag-ab-{1,2}.json`: Android emulator, Perfetto's scheduling. CPU ms per thread in the 600 ms after each drag up starts, per drag. `Lynx_TASM1` is the engine thread, `flock.perfprobe` the UI thread.

The traces themselves aren't here; I can share them.

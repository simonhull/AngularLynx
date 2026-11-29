# A list's threshold item counts as numbers

Per-swipe summaries of the Pixel 9 Pro Fold runs, read from each run's Perfetto trace (SurfaceFlinger's frame timeline and the app's `P:` trace marks). Each file is one run: a cold start, then 11 half-screen flings in 150 ms, 4 s apart. `scroll_ms` is the swipe's length from its first frame to its last; `marks` are the Pokédex's trace marks within it, in ms from the swipe's start.

- `pixel-list-ab-before-{1,2,3}.json`: the benchmark's AngularLynx app on master's runtime.
- `pixel-list-ab-after-{1,2,3}.json`: the same app on the branch's runtime. Runs alternated before, after.
- `pixel-list-{1,2,3}.json`: the diagnosis runs with marks (`P:lower` is `bindscrolltolower`, `P:loadNext` the page's request, `P:response-N-*` its response, `P:page-N` the rows handed to the list, `P:rendered-N` their first render).
- `pixel-list-threshold3x-1.json`, `pixel-list-threshold5-1.json`: the threshold three times larger, and fixed at 5 from the first render, still bound as an attribute.
- `pixel-list-property-1.json`: the threshold bound as a property.

The traces themselves (65 to 80 MB each) aren't here; I can share them.

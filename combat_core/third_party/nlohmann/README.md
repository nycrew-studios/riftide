# nlohmann/json (vendored)

- Release: v3.12.0 (2025-04-11), single header `json.hpp` from the GitHub release assets
  (https://github.com/nlohmann/json/releases/tag/v3.12.0)
- SHA-256 of `json.hpp`: `aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63`
- Licence: MIT, `LICENSE.MIT` copied from the same tag.

Used only by `combat_core/src/*.cpp` to read pose files and replay scripts and to
write state dumps; no header in `combat_core/include/` includes it. Both builds
define `JSON_NOEXCEPTION` because godot-cpp compiles with `-fno-exceptions`;
the loader checks types before every access instead of relying on throws.
Do not edit; replace the file to upgrade and update the hash above.

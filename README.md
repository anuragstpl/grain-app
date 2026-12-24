# Grain

A film camera for Android and iOS. Pick one of 24 film stocks (warm colour negative,
slide, tungsten cine, black and white, instant, early digital) and the viewfinder shows the
look live. Every photo is saved at full resolution with an orange date stamp, light leaks,
grain and an optional border (white, instant print or 35 mm film strip). You can also
develop photos you already have. Free, with one banner ad: every film is included.

Built with [Tauri 2](https://tauri.app): a Rust core shared by Android and iOS, and an
HTML/TypeScript interface with a WebGL film shader.

## What it fixes

The 1- and 2-star reviews of popular paid film-camera apps keep coming back to the same
things, so:

- **"Just filters, not worth the price"**: every stock is a full development model (white
  balance, curves, split toning, halation, grain, softness), and all of them are free.
- **Soft, low-resolution photos**: photos are developed at full resolution (up to 4096 px
  on the long side), not saved from the preview.
- **Photos that don't save, or can't be found**: every photo goes to DCIM/Grain and shows
  in the in-app roll.
- **No way to turn off the shutter sound**: it's a switch in settings.

## Layout

| Path | What |
| --- | --- |
| `crates/grain-core` | Film stocks, the roll of shots, EXIF writer (with tests) |
| `src-tauri` | App commands: saving shots, the roll, sharing |
| `plugins/mobilekit` | Native bits: AdMob banner, camera permission, gallery, share sheet, rating prompt (Kotlin + Swift) |
| `src` | Screens: camera, roll, photo, develop; `develop.ts` is the film shader, `print.ts` the date stamp and borders |
| `branding` | Icon and store graphics |

## Build

```
npm ci
npm run tauri android build -- --aab
```

`cargo test --manifest-path crates/grain-core/Cargo.toml` runs the core tests.

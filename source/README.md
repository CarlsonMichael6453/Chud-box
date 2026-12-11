# Chud Box

Live site: https://carlsonmichael6453.github.io/Chud-box/

In the GitHub repo, the repository root is the built site that GitHub Pages serves (`index.html`, `.nojekyll`, `assets/`, `chud/`, and the rest). This `source/` folder is the readable app. Do not replace those root files until you are publishing a new build.

## Run locally

```bash
cd source
npm install
npm run dev
```

Open http://127.0.0.1:47321/Chud-box/ . The Vite `base` is `/Chud-box/`, matching the Pages URL.

## Rebuild and publish

You don't need to build by hand. Push changes under `source/` to any branch and
[`.github/workflows/build-site.yml`](../.github/workflows/build-site.yml) installs, lints,
typechecks, runs `vite build`, and commits the result to the repository root on that same
branch. Merging to `main` publishes it on GitHub Pages.

To build by hand instead, run `npm run build` from `source/`, then copy the contents of
`dist/` to the repository root (the folder that contains this `source/` directory),
including `index.html`. Keep `.nojekyll` at that root.

## How the box works

- About 1 in 7 boxes holds a premium chud (`PREMIUM_CHANCE` in `src/logic.ts`). Within a
  tier, every chud is equally likely.
- Tap a running clip to skip it. If the phone pauses a clip (switching apps, locking the
  screen), it resumes when you come back. If a clip can't play, the chud's still shows with
  its name and buttons.
- Clips use the chud's still as their poster. Stills are 512px WebP files.
- The service worker caches the app, fonts, chud list, box images, and every still on the
  first visit, so the box opens offline (clips stay online-only).

## Sound

Clip volumes were evened out so the loudest moment of each clip is about the same level.
Mint Spiral-Eye and Teal Smug Mustache have no sound in their clips, and Blue Glasses only
has a tiny click, so those three need new audio. Beige Mildly Inconvenienced and Patch Notes
were much quieter than the rest and have been raised to the same level.

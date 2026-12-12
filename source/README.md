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

- About 1 in 7 boxes holds a rare chud (`PREMIUM_CHANCE` in `src/logic.ts`). Within a
  tier, every chud is equally likely. The files and the code call the rare tier `premium`;
  players only ever see the word "rare".
- The box keeps a promise: after 4 repeats in a row, the next box holds a chud the player
  doesn't have yet (`REPEAT_LIMIT` in `src/logic.ts`). That brings a full set of 25 down from
  about 171 boxes on average to about 62. Change the one number to make the game longer or
  shorter. From the second repeat in a row, the home screen says the box is paying attention.
- The collection can show everything, only the missing slots, or only the rare ones.
- Share sends the chud's picture and the link right away. "Share the clip" sends the video
  once it has downloaded.
- Finding the last chud pops up a finish card with confetti and a fanfare. From then on the
  box on the home screen glows gold and the collection says "complete".
- Tap a running clip to skip it. If the phone pauses a clip (switching apps, locking the
  screen), it resumes when you come back. A phone will only play sound on a video that was
  started by a tap, so the chud clip is primed during the tap on the box. If it still won't
  start with sound, the picture plays and a "tap for sound" button unmutes it. If a clip
  can't play at all, the chud's still shows with its name and buttons.
- Clips use the chud's still as their poster. Stills are 512px WebP files.
- The service worker caches the app, fonts, chud list, box images, and every still on the
  first visit, so the box opens offline (clips stay online-only).

## Sharing and icons

- `index.html` holds the link-preview tags (title, text and `public/og-image.jpg`). They use
  the full GitHub Pages address, so update them if the site moves to its own address.
- `public/icons/` has the plain icons, two "maskable" ones for Android's round and squircle
  shapes, and `apple-touch-icon.png` for iPhone home screens.
- The credit under the title and in the collection says KoiFlame Studios. There is no
  feedback link yet; add one next to the credit in `src/App.tsx` once there is an address
  for it.

## Sound

The app makes its own small sounds in the browser (`src/sound.ts`): a pop on the box, a tick
on buttons, a quiet rising tone under the box video when the roll is rare, and a short tune
when a chud's name comes up, with a longer one for a rare chud and a fanfare for the full
set. Android phones also buzz. The sound button turns all of it off along with the clips.


Clip volumes were evened out so the loudest moment of each clip is about the same level
(around −2 to −5 dB). Beige Mildly Inconvenienced and Patch Notes were raised earlier.
Indigo Dramatic Sigh, Loading Screen, Blue Glasses, and Mint Spiral-Eye were quieter than
that and have been raised to the same peak range. The picture in those clips is unchanged.

Mint Spiral-Eye, Teal Smug Mustache and Blue Glasses came without sound. Their sound was
made in code and timed to what each one does on screen (a laugh for every bob, a dizzy
"woo" that follows the sway, a smug hum and a slide whistle when he tips over). The
picture in those three clips is untouched. If they don't sit well next to the other 18,
remake those clips the way the rest were made and drop the new files in place.

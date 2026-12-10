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

From `source/`:

```bash
npm run build
```

Copy the contents of `dist/` to the repository root (the folder that contains this `source/` directory), including `index.html`. Keep `.nojekyll` at that root. Commit and push `main` so GitHub Pages picks up the new build.

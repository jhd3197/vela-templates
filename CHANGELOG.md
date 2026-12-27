# Changelog

## Unreleased

### Added

- **An app's tabs move into the bar of its window.** A Vela that can draw them
  there shows the tabs, the refresh button and the short note beside them in the
  window's own bar, so a window has one bar and not two. The app keeps drawing
  them itself in an older Vela and wherever there is no such bar. An app that
  uses `createShell` needs only the new `vela-shell.js` and `vela-shell.css`.
- **Credit the projects an app is made of.** A repository lists them once in
  `third-party/`, with their license files. `tools/notices.mjs` writes
  `THIRD-PARTY.txt` for the package and the About section inside the app, and the
  release check fails when they differ.
- `vela-sync.js` joins changes made on two devices at the same moment and asks only
  when one would undo the other. A service that refuses to show something is no
  longer answered with advice to replace the key.
- `vela-files.js` saves and opens files with a size limit that is checked before
  reading, makes a PNG at once so the click that asked for it still counts, and shows text to copy for kinds of files Vela cannot save.
- A list app can work out text from one entry, to copy or save, with `result` in
  `fields.js`. An app that reads a service can ask for the next part by counting
  items or pages, and name its own text and time. The tests, the pretend service
  and the listing pictures of a new app follow its own sample.
- New apps are checked against contract 0.7, where a sign-in can ask for more than
  a password.
- A license opened under About stays open when the app redraws, a warning about
  something that was not saved stays in view on a long screen, and the color of a
  chosen row stays inside its list. Tests that run side by side no longer talk to
  each other's Vela when they are handed the same port.
- The browser test bench can take an app through an update, a restart, a rollback
  and a new installation, open it in a Vela that grants nothing optional, and
  read the file a button saves. It also finds a screen that scrolls sideways
  inside the page.
- **`starters/local`**: a list that lives in Vela. One file, `fields.js`, says
  what is kept about each thing; the screens, form, search, order and CSV copy
  follow from it. Two devices can change the list at once without losing a
  change, and removing can be undone.
- **`starters/integration`**: readings and a list from a service somebody
  already runs, described in one file, `source.js`. It explains first setup, has
  a labelled demo, reads long lists in parts, keeps the last answer with its
  date when the service fails, and asks before it uses old favorites with
  another account.
- **`recipes/`** describes how to connect 23 services: what to enter, what the
  app may ask for and which version it was written for. `verifiedWith` says
  whether that was a simulator or the service itself.
- **`recipes/handoffs/`**: flows for n8n, Node-RED and Home Assistant that start
  an automation in Vela. The secret stays in the program's own credentials, and
  sending the same message twice does nothing twice.
- **`kit/`**: the one source of the files that start with `vela-`: the frame
  around an app, reading a service, saving, pictures and controls.
  `scripts/sync-kit.py` copies them and the checks fail when a copy differs.
  Desk summaries are sent one at a time, so an older one cannot replace a newer
  one. No picture is loaded with a key that the service refused.
  Pictures already on screen keep their address, one whose address ended is
  asked for again, and a demo can draw its own, or say it has none. A picture in the panel of an
  open item keeps its height when the panel is long. An app that reads its
  service seldom still notices within half a minute that it was disconnected or
  that another service was connected. An app can explain an answer that was not
  a good one in its own words. A field keeps its focus and half-typed text while
  notes above it come and go, a slow read never brings back an older document,
  and a picture that fails once is asked for again.
- **`repository/`**: what the generator puts around an app: tests with a pretend
  service and a disposable Vela that stays offline, checks and release workflows, a ZIP builder
  whose bytes do not depend on the computer, and a listing draft. The pretend
  service follows the app's own files.
- Notebook users can preview a local UTF-8 file before appending it to a draft.
  Saving is still explicit. Older SDKs keep the original editor.

- **`starters/managed-service`**: a starter for packaging an application that
  already runs as its own HTTP server, so Vela can install it, run it and
  publish it on a web address of its own. It carries a manifest v3 skeleton with
  one artifact slot per operating system *and* CPU architecture, `PACKAGING.md`
  with the reasoning behind each field and a compatibility checklist, a
  placeholder upstream licence file, and `validate.mjs`: a dependency-free check
  that refuses the placeholders, verifies any bundled archive's checksum and
  size, rejects a `latest` URL or an argument placeholder Vela cannot fill, and
  can probe a running application's readiness path. The starter is deliberately
  left unfilled, and its own validator refuses it until an author supplies real
  release metadata. PACKAGING.md also states the one compatibility rule a
  browser check turned up: a Vela window frames an app cross-site, so an
  application whose session cookie is `SameSite=Lax` or `Strict` cannot stay
  signed in inside one, and `view.embedding: "external"` is how a package says
  so in advance.
- A shared app layout every starter now ships: `vela-app.css` and
  `vela-theme.js` give an app the Vela server's surfaces, spacing, controls and
  light/dark appearance without sharing host code, DOM or credentials. The
  stylesheet covers a single work surface and a navigation panel beside one,
  including the narrow-window behavior where the panel is the first screen. The
  README explains adopting it and keeping your own accent colour.

### Changed

- The dark colors in `vela-app.css` are the ones Vela itself uses now, so an app
  and the window around it are one surface.
- Every starter fits a phone. `vela-app.css` now sizes the app to the frame the
  server gave it rather than a viewport unit, and a new `vela-viewport.js`
  mirrors the insets the server reports — browser chrome, a device safe area, an
  open keyboard — onto `--vela-inset-*`. The layout subtracts them once, on the
  outermost box, so nothing inside has to measure anything or subtract the same
  keyboard twice. Fields render at 16 pixels or more on touch so tapping one
  does not zoom the page, larger inherited text is preserved, ordinary controls
  lose the double-tap delay while pinch zoom, panning and selection stay
  available, the note list contains its own scroll chaining, and dialogs fit and
  scroll on a short screen. Copy `vela-viewport.js` beside `vela-theme.js` and
  load it after the SDK; an app without it keeps working, with the insets at
  zero.
- The notebook starter uses the shared layout and reports its state in the
  server's own visual language.

## 0.1.0 - 2026-09-14

### Added

- App starters and connection recipes for Vela developers.
- Independent GitHub downloads, artifact checks and automatic releases after main updates.
- Contributor, security and funding information with shared changelog instructions.

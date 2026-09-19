# Packaging an existing web server for Vela

This starter is for an application that already exists and was never written for
Vela — a self-hosted notes app, a feed reader, a media server. Vela installs its
release, runs it as a program on the user's computer, and publishes it on a web
address of its own. The application keeps its own interface, accounts and
database.

If you are writing a *new* app for Vela, you want the `notebook` starter and the
SDK instead. The two paths do not overlap:

| You have | Use |
| --- | --- |
| An application you are writing, that should use Vela's storage, actions and widgets | The SDK starter, manifest v2 |
| An application that already runs as its own HTTP server | This starter, manifest v3 |

## What you are promising

A v3 package says: *here is a program, here is where it came from, here is
exactly which build to run on each kind of computer, here is how to start it,
here is how to know it is ready, and here is the one directory its data lives
in.* Vela does the rest.

It also says, unavoidably: **this program runs with the user's own
operating-system permissions.** Vela shows that in the install review in those
words. Package software you would install yourself.

## Filling in `app.json`

Every field marked `REPLACE-ME` has to change. Work through them in this order.

### 1. Identity and source

`id` is a lowercase slug and becomes the app's hostname
(`<id>.apps.localhost`), so choose it once and keep it: changing it makes a
different app with different data. `source.upstream` must point at the **exact
release tag**, never a `latest` link — an install review that cannot name the
bytes it is approving is not a review. `source.license` and the
`LICENSE-upstream.txt` beside this file carry the upstream project's terms;
replace the placeholder with the real licence text.

### 2. One artifact per operating system *and* CPU

There is no combined `posix` target. An `arm64` machine given an `x64` build
fails with an unreadable exec error; Vela refuses to run anything when no entry
matches both, which is a message a person can act on.

For each build you ship, take the `sha256` and the exact byte `size` from the
upstream project's own checksum file and release asset list. Both are checked
before anything is extracted, and the install review is bound to that digest.

Choose one delivery per artifact:

- **`url`** — an HTTPS link to the upstream release asset. Vela downloads it,
  verifies it and expands it during the install review. Your package stays a few
  kilobytes. Use this when the upstream project publishes stable release URLs.
- **`file`** — a path inside your own package. Use this when you need the bytes
  to travel with the package, for an air-gapped install or an upstream that does
  not keep old releases.

`executable` is the path *inside the extracted archive*, not inside your
package.

### 3. The command

`args` is an argument vector. There is no shell, so there is no quoting to get
wrong and nothing for a value to escape. Only these placeholders exist:

| Placeholder | What Vela substitutes |
| --- | --- |
| `{port}` | The loopback port Vela allocated for this run |
| `{host}` | The address to bind, from `service.endpoint.bind` |
| `{dataDir}` | The absolute path of `service.data.directory` |
| `{codeDir}` | The absolute path of the extracted release |
| `{appId}` | This app's id |
| `{publicUrl}` | The address Vela publishes this app on |

`{publicUrl}` matters for any application that builds absolute links — share
URLs, webhook callbacks, password-reset emails. Pass it if the application has
an option for it.

`workingDirectory` is `code` or `data`. Prefer `data` for an application that
writes relative paths.

`environment` is for reviewed, non-secret settings only. Vela adds it to a
minimal environment; it never passes its own credentials, and it will refuse a
value containing a placeholder it does not know.

### 4. Readiness

`readiness.path` must be something the application answers **only once it can
serve requests**. A listening socket is not readiness: most servers bind their
port before they have finished migrating their database, and a Vela that trusted
the socket would open a window onto an error page.

If the application has a health endpoint, use it. If it does not, use the
cheapest page that requires the database to be up. Set `startTimeoutSeconds`
generously enough for a first-run migration on a slow disk.

### 5. Data

`data.directory` is one relative directory under the app's own storage. It
survives Stop, a Vela restart, a code replacement and removal of the app.

Point the application's *entire* data root at it — database, uploads, cache,
everything it writes. An application that also writes to a home-directory config
path will lose that half on a restore, and the backup will be quietly
incomplete.

`backup: "stop-and-copy"` is the only method this host revision implements: Vela
stops the service, copies the directory, verifies the copy and starts the service
again. That is what makes a snapshot of a SQLite database with a write-ahead log
trustworthy.

### 6. Presentation

Leave `view.embedding` as `auto` unless the application sets `X-Frame-Options`
or a frame-blocking CSP. Vela never strips an upstream frame defence to force an
application into a window; if the application refuses to be framed, set
`external` so Vela offers a browser tab instead of a blank rectangle.

### Will it work inside a window?

Vela shows a managed app in a window by putting it in a frame on its own
hostname. That frame is **cross-site** with the Vela dashboard, and there is no
way for it not to be: giving the application a hostname of its own is what lets
it own its whole address, and a different hostname is a different site.

That has one consequence worth knowing before you package anything:

> An application whose session cookie says `SameSite=Lax` or `SameSite=Strict`
> will not stay signed in inside a Vela window. The browser will not send that
> cookie to a page shown inside another page, and Vela does not rewrite it --
> an application's cookie policy is the application's to choose.

An application is usable in a window when it authenticates with a bearer token
held in its own page, or with a cookie it sets `SameSite=None; Secure`. Vela's
own gateway cookie is `SameSite=None`, so a browser that blocks cookies inside
frames altogether will show Vela's "cannot open in this window" page with a link
that opens the app in a tab.

Check this early. If the application cannot keep a session in a frame, set
`view.embedding` to `external` so Vela offers a browser tab from the start
instead of a window that quietly signs the person out.

## Checking your package

```bash
node validate.mjs .
```

It refuses the placeholders, checks every path and digest it can check locally,
and tells you what is still missing. Add `--probe http://127.0.0.1:PORT` while
the application is running to check that your readiness path really answers.

Then import the folder through **Marketplace → Add an app** in a Vela you do not
mind breaking, and walk the checklist below.

## Compatibility checklist

Run these against a real installation with disposable data. Each one is
something that has gone wrong for a real application.

- [ ] The install review shows the right build for this computer, the real
      source URL and the real licence.
- [ ] The app starts and reaches readiness. Check the app's log in Vela if it
      does not: the failure message quotes the last lines.
- [ ] Its own pages, styles and scripts load at the root of its address. An
      application that assumes it is at a sub-path will show an unstyled page.
- [ ] Signing in works, and staying signed in works — that exercises the
      application's cookies and any bearer refresh.
- [ ] Uploading and downloading a file works, including a large one.
- [ ] Anything the application streams — an event stream, a progress feed —
      keeps streaming. If it needs WebSocket, this host revision cannot carry it
      yet; declare `websocket: "unsupported"` and say so in the description.
- [ ] A deep link works: open a page inside the app, copy the address, open it
      in a new tab through Vela.
- [ ] Stop and start it. Its data is still there.
- [ ] Restart Vela. If **Start with Vela** is on, it comes back; if you stopped
      it by hand, it stays stopped.
- [ ] Take a backup, add something, restore the backup. The something is gone
      and the rest is intact.
- [ ] Update to a newer release, check your data survived, then **Go back** and
      check the older version runs against its own data.
- [ ] Remove the app. Its data is still on disk, where the confirmation said.

Anything on that list that cannot be made to pass belongs in the package
description, not left for the person installing it to discover.

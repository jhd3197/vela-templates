# Projects this app is made of

`parts.json` lists every project whose code is in the app, was changed for it, or
answers it. Copy the license file of each one into this folder, byte for byte.

```text
node tools/notices.mjs            write what goes into the package and under About
node tools/notices.mjs --check    fail if that is not up to date
```

The top of `tools/notices.mjs` explains the fields.

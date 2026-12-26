# The demo site

[simdows.coeurnix.workers.dev](https://simdows.coeurnix.workers.dev) is a static site on Cloudflare, plus a few lines of Worker code that join files above Cloudflare's size limit.

| File | Contents |
|---|---|
| `configs/` | One configuration per demo. These are ordinary Simdows configurations and good examples to copy |
| `demos.mjs` | Titles and texts of the gallery |
| `sources.mjs` | Every third-party program: where it comes from, its license and its source code. The programs themselves are not in this repository |
| `files/` | Our own small programs that the demos open |
| `web/`, `play.html` | The pages |
| `prepare.mjs` | Makes the three saved disks, by clicking through Dev-C++'s setup and the first starts of Eclipse and NetBeans in a headless browser |
| `build.mjs`, `worker.js` | Put everything together in `site/` |

```
npm run build
node demos/build.mjs            # downloads about 560 MB once, checks every file against checksums.json
node demos/prepare.mjs devcpp   # only when files/*.simdows are missing, then build again
node demos/prepare.mjs eclipse
node demos/prepare.mjs netbeans
cd demos && npx wrangler dev    # or: npx wrangler deploy
```

If you are the author of one of these programs and would rather not see it here, please open an issue and it will go.

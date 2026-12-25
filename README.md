# Simdows OS

![The Simdows desktop with a folder, a command prompt and Notepad](docs/desktop.png)

Simdows runs unmodified 32-bit Windows programs in a web page. It is an original implementation of the Windows XP SP3 user-mode environment: x86 code is translated to WebAssembly as it runs, and the Win32 API is provided by JavaScript and WebAssembly written from public documentation and behavioural tests. It contains no Microsoft code and no code from other emulators or compatibility layers.

This is a **public testing release**. Many programs work, many will not. [What works and what doesn't](docs/compatibility.md) is kept honest on purpose.

- No installation, account or server: everything runs in the visitor's browser, also offline after the first visit.
- About 510 KB to download (Brotli), about 0.1 s to start.
- A desktop with file manager, command prompt, notepad and settings, or a single program embedded in your page.
- A start page where you pick an environment, or drop a program to run it at once.
- Drag files and folders in, and drag them out again. Folders can be packed into a ZIP file.
- Batch files, and the command line tools that installers rely on.
- Several tabs at the same time, each with its own environment.
- Snapshots, clones, full export and import, disposable sessions. Everything stays in the browser's private storage.

Among the programs that ran: Eclipse 2.1 on Sun's J2SDK 1.3, Half-Life: Uplink, the Unreal Tournament and Quake III demos, Python 2.7 and Notepad++.

## Try it

You need Node 20 or later, and Rust with the `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`).

```
npm install
npm run build      # writes dist/
npm run serve      # serves dist/ on this computer
```

`dist/` is a static site: any HTTPS host works. Use a current Chrome, Edge, Firefox or Safari with WebAssembly SIMD and WebGL2. Development and automated testing so far used Edge on Windows only.

## Embed it

```html
<script type="module" src="https://your.site/simdows/simdows.js"></script>
<simdows-os src="app.json" mode="app" style="width:800px;height:600px"></simdows-os>
```

```json
{
  "name": "My program", "id": "my-program", "mode": "app",
  "files": [{ "path": "C:\\App", "url": "app.zip", "unzip": true }],
  "start": ["C:\\App\\app.exe"],
  "exit": "close"
}
```

See [Embedding and configuration](docs/embedding.md) and the working page in [`examples/`](examples/).

## Develop

| Command | What it does |
|---|---|
| `npm test` | Headless tests: CPU, Win32 behaviour compared with output recorded on Windows, storage, archives |
| `npm run test:browser` | The same programs plus graphics, audio, desktop and embedding, in headless Edge or Chrome |
| `npm run test:arity` | Compares the argument count of every export with the MinGW import definitions (needs `pip install ziglang`) |
| `npm run bench` | Speed against the same programs run natively (Windows only) |

[Architecture](docs/architecture.md) explains how the pieces fit together, and [Contributing](CONTRIBUTING.md) what a change needs.

## Legal

"Windows" is a trademark of Microsoft. Simdows is not affiliated with or endorsed by Microsoft. You need the right to use the programs you run in it.

## License

[MIT](LICENSE), copyright Coeurnix. Programs you run in Simdows keep their own licenses.

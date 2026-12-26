# Embedding and configuration

`simdows.js` defines one custom element, `<simdows-os>`. Serve the whole `dist/` folder together; the element loads its worker and `core.wasm` from beside the script, or from the `base` attribute.

| Attribute | Meaning |
|---|---|
| `src` | Address of a JSON configuration or an exported `.simdows` package |
| `mode` | Overrides `mode` in the configuration |
| `autoboot="false"` | Wait for `boot()` |
| `untrusted` | Always ask the visitor before running the configuration |
| `base` | Folder that holds the Simdows files |

A configuration set by your page (`element.config = {…}` or `boot({…})`), or loaded from your own origin, starts at once. One from another origin, or from a file the visitor opens, first shows what it will run and which permissions it wants.

## Configuration

Every key is optional. Unknown keys are an error, so typing mistakes don't pass silently.

| Key | Default | Meaning |
|---|---|---|
| `name` | `"Simdows"` | Shown on the start screen |
| `id` | `"default"` | Name of the stored environment. Give each application its own |
| `memory` | `512` | MB per program, 32–2047 |
| `cpu` | `1` | Share of one core, 0.05–1 |
| `storage` | `4096` | MB of files |
| `maxProcesses` | `32` | |
| `display` | `{width: 0, height: 0, scale: "fit", smooth: true}` | 0 follows the element. `scale`: `fit`, `integer`, `stretch`, `none` |
| `audio` | `{enabled: true, volume: 1}` | |
| `input` | `{gamepad: true, map: null, pointerLock: true}` | `map` assigns keys to pad controls, e.g. `{"b0": "Space", "a0-": "ArrowLeft"}` |
| `mode` | `"desktop"` | `desktop`, `app` (program windows only) or `fullscreen` (the program fills the element) |
| `persistence` | `"persistent"` | `persistent`, `temporary` (gone on close), `readonly` (C: cannot change), `disposable` (starts from the stored state, keeps nothing) |
| `disk` | `[]` | Saved disks and change sets to start from: an address, `{url \| data \| base64}`, or a list. See [Saving the disk](#saving-the-disk) |
| `files` | `[]` | `{path, url \| text \| base64 \| data, unzip}`. With `unzip`, `path` is a folder |
| `directories` | `[]` | Folders to create |
| `mounts` | `[]` | Disc images: `{name, url \| data, drive}` |
| `registry` | `{}` | `{"HKCU\\Software\\App": {"Lang": "en", "Level": 3}}` |
| `install` | `[]` | Commands run once, in order, when the environment is first prepared |
| `start` | `[]` | Commands run on every start |
| `exit` | `"none"` | When the started programs have ended: `none`, `close` or `reset` |
| `permissions` | `{network: [], clipboard: true, upload: true, download: true, saveDisk: true}` | `network` lists the hosts programs may contact over HTTP. `saveDisk` allows saving the disk to a file |
| `wallpaper` | `"horizon"` | |
| `console` | `true` | `false` hides console windows; their text still arrives as `output` events |
| `debug` | `false` | Report missing functions as `log` events |

A command is a string or `{"command", "args", "cwd", "env"}`. Without `cwd` a program starts in its own folder, those of Windows in `C:\`.

Networking is off by default. Granted hosts are reachable through `wininet` and `urlmon` only, and the browser's cross-origin rules still apply. Sockets work between programs in the same environment, not to the outside.

## Controlling it from your page

```js
const os = document.querySelector('simdows-os');
await os.boot({ id: 'tool', mode: 'app', persistence: 'temporary' });
await os.fs.write('C:\\work\\in.txt', 'hello');
const job = await os.run('C:\\WINDOWS\\system32\\cmd.exe', '/c copy C:\\work\\in.txt C:\\work\\out.txt');
const code = await job.exited;
const bytes = await os.fs.read('C:\\work\\out.txt');   // Uint8Array
```

- **Life cycle:** `boot(config)`, `shutdown()`, `pause(on)`, `sleep()`, `wake()`, `reset()`, `stats()`
- **Programs:** `run(command, args, {cwd, env})` gives `{pid, exited, kill()}`; `processes()`
- **`fs`:** `list`, `read`, `write`, `mkdir`, `remove`, `move`, `copy`, `exists`, `extract(archive, folder)`, `mount(name, file, drive)`, `eject(drive)`
- **`registry`:** `get(key, name)`, `set(key, name, value)`, `keys(key)`, `remove(key, name)`
- **Environments:** `snapshot(name)`, `restore(snapshot)`, `environments()`, `clone(id, name)`, `deleteEnvironment(id)`
- **Packages:** `exportPackage({config, environment})` returns one self-contained file that `src` can load
- **Disk:** `saveDisk({changes})` returns a `Blob`, `applyDisk(data)` loads one into the running environment, `canSave` tells whether saving is allowed
- **`screenshot()`** returns the current picture

Events: `ready`, `start` and `exit` (a program began or ended), `finished` (all started programs ended, `detail.code`), `output` (console text), `crash`, `error`, `log`, `saved`, `shutdown`.

## Saving the disk

The state of drive C: and the registry can be saved to a file and used by another configuration. Running programs and their memory are not part of it.

| File | Contents | Use |
|---|---|---|
| Complete disk | All programs, files and settings | Works on its own |
| Change set | What was added, changed or removed since the environment was prepared | Small; belongs with the disk or configuration it was made from |

Visitors save one under Settings → Environments → **Save the disk to a file**. A page calls `saveDisk()`:

```js
const os = document.querySelector('simdows-os');
const all = await os.saveDisk();                  // Blob, a complete disk
const diff = await os.saveDisk({ changes: true }); // Blob, only the changes
```

Name the files under `disk` in a later configuration:

```json
{
  "name": "My program", "id": "my-program-2",
  "disk": ["base.simdows", "level-1.simdows"],
  "start": ["C:\\App\\app.exe"]
}
```

- `disk` applies when an environment is created. An `id` that already exists keeps its own state, so use a new `id` or `reset()` to start again from the files.
- Order: complete disk, then `files`, `directories`, `registry` and `install`, then the change sets as listed.
- A change set remembers what it was made from. Applied to something else it still loads, and a message says that files may be missing.
- `applyDisk(data)` works on the running environment and closes its programs. A complete disk replaces drive C: and the registry, a change set is merged into them.
- `permissions.saveDisk: false` turns saving off: the buttons disappear and `saveDisk()` fails. This is a setting for ordinary use, not copy protection, because everything the page loads is in the visitor's browser anyway.

## Addresses of the stand-alone page

`index.html` accepts these parameters after `?` or `#`:

| Parameter | Effect |
|---|---|
| `config=app.json` | Loads a configuration or package, after asking the visitor |
| `launcher` | Shows the start page even when an environment exists |
| `temporary` | Starts an environment that is gone when the tab closes |
| `debug` | Logs missing functions to the browser console and enables tracing |

An environment can run in one tab at a time. If it is already open elsewhere, the stand-alone page asks the visitor what to do, and an embedded element works on a temporary copy that is not saved; `boot(config, { take: true })` moves it to this tab instead. Use a different `id` for each application, or `persistence: "temporary"` if visitors may open your page several times.

## Embedding through an iframe

Framing `index.html?parent=https://your.site` gives your origin its own environment and lets you send `{simdows: 1, id, op, args}` with `postMessage`. Operations: `run`, `processes`, `write`, `read`, `list`, `pause`, `snapshot`, `saveDisk`, `applyDisk`, `shutdown`.

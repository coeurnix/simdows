# Simdows

**Old Windows programs, in your browser.**

[![Eclipse 3.7 running in Simdows, with the Java fireworks program it just compiled](demos/web/shots/eclipse.jpg)](https://simdows.coeurnix.workers.dev/play/eclipse)

That is [Eclipse](https://simdows.coeurnix.workers.dev/play/eclipse) from 2012, the original Windows download, in a browser tab. It has just compiled a small Java program and started it in a second Java virtual machine. Nobody installed anything, and it doesn't matter whether the computer underneath is a Mac, a Linux laptop or a Windows PC.

Simdows runs unmodified 32-bit programs from the Windows XP years. It translates their machine code to WebAssembly while they run, and answers their calls to Windows with its own implementation of them. There is no copy of Windows inside.

## Use it

**In your browser:** [open Simdows](https://simdows.coeurnix.workers.dev/app/) and drop a program, installer or ZIP file onto the page. Programs run on your own computer; your files are not uploaded anywhere. After the first visit it also works offline, and your browser can install it as an app.

**On your own computer:** [download the latest release](https://github.com/coeurnix/simdows/releases/latest), about 0.7 MB. Unpack the ZIP and double-click the starter for your system. That's all. You don't need Node, Rust or anything else from this repository. (On Mac and Linux the starter uses Python 3, Ruby or PHP, one of which is often there already.)

**On your own web site:** the `app` folder of that download is a finished static site. Copy it to any HTTPS host.

## Try something

Each of these loads the original program from a small [configuration file](demos/configs) and starts it. [All demos are here](https://simdows.coeurnix.workers.dev).

| | | |
|---|---|---|
| [![Eclipse](demos/web/shots/eclipse.jpg)](https://simdows.coeurnix.workers.dev/play/eclipse)<br>**[Eclipse 3.7](https://simdows.coeurnix.workers.dev/play/eclipse)** with Java 7. Change the fireworks, press Run | [![NetBeans, its form designer and the word game it built](demos/web/shots/netbeans.jpg)](https://simdows.coeurnix.workers.dev/play/netbeans)<br>**[NetBeans 7](https://simdows.coeurnix.workers.dev/play/netbeans)** and its form designer. F6 starts the game | [![Blender with a rendered snowman](demos/web/shots/blender.jpg)](https://simdows.coeurnix.workers.dev/play/blender)<br>**[Blender 2.49](https://simdows.coeurnix.workers.dev/play/blender)** renders a snowman. Press F12 |
| [![Fractint drawing two hypnotic eyes](demos/web/shots/fractint.jpg)](https://simdows.coeurnix.workers.dev/play/fractint)<br>**[Fractint](https://simdows.coeurnix.workers.dev/play/fractint)** in its 32-bit version. Press + and stare | [![Dwarf Fortress creating a world](demos/web/shots/dwarf-fortress.jpg)](https://simdows.coeurnix.workers.dev/play/dwarf-fortress)<br>**[Dwarf Fortress](https://simdows.coeurnix.workers.dev/play/dwarf-fortress)**, dreaming up a world | [![OpenTTD](demos/web/shots/openttd.jpg)](https://simdows.coeurnix.workers.dev/play/openttd)<br>**[OpenTTD](https://simdows.coeurnix.workers.dev/play/openttd)**, trains and towns |
| [![Freedoom](demos/web/shots/doom.jpg)](https://simdows.coeurnix.workers.dev/play/doom)<br>**[Chocolate Doom](https://simdows.coeurnix.workers.dev/play/doom)** with Freedoom | [![Beneath a Steel Sky](demos/web/shots/steel-sky.jpg)](https://simdows.coeurnix.workers.dev/play/steel-sky)<br>**[Beneath a Steel Sky](https://simdows.coeurnix.workers.dev/play/steel-sky)** in ScummVM | [![Neverball](demos/web/shots/neverball.jpg)](https://simdows.coeurnix.workers.dev/play/neverball)<br>**[Neverball](https://simdows.coeurnix.workers.dev/play/neverball)**, in OpenGL |
| [![Dev-C++ and a plasma](demos/web/shots/devcpp.jpg)](https://simdows.coeurnix.workers.dev/play/devcpp)<br>**[Dev-C++](https://simdows.coeurnix.workers.dev/play/devcpp)** with a real GCC. Press F9 | [![Python and Tkinter](demos/web/shots/python.jpg)](https://simdows.coeurnix.workers.dev/play/python)<br>**[Python 2.7](https://simdows.coeurnix.workers.dev/play/python)** with IDLE and Tkinter | [![Celestia](demos/web/shots/celestia.jpg)](https://simdows.coeurnix.workers.dev/play/celestia)<br>**[Celestia](https://simdows.coeurnix.workers.dev/play/celestia)**, once around the Earth |

There is also the [Quake III Arena demo](https://simdows.coeurnix.workers.dev/play/quake3), which you install first, just like in 1999, three [installers](https://simdows.coeurnix.workers.dev/play/installers) for the joy of clicking Next, a drawer of [puzzles](https://simdows.coeurnix.workers.dev/play/puzzles), a [command line](https://simdows.coeurnix.workers.dev/play/command-line) with a C compiler, [Barrage](https://simdows.coeurnix.workers.dev/play/barrage), and a tiny [Christmas game](https://simdows.coeurnix.workers.dev/play/love).

## Why it's nice to have

There are thousands of good programs that nobody will ever update. Some you miss, some you still need for one old file, and some you'd rather not run on your real computer at all.

In Simdows a program gets its own pretend PC inside the browser's sandbox. It can't see your files, only what you give it, and it has no network unless a configuration grants one. If it makes a mess, throw that PC away, or run it as a temporary one that forgets everything. If you like how it's set up, save the disk to a file and carry on elsewhere.

## A safer place for suspicious programs

Found an old installer on a forum, a disk full of files from 2003, or an `invoice.exe` that nobody asked for? Simdows is a good place to have a first look at a program that may be infected, or that may be malware itself.

There are two walls between it and you. The program only ever sees a pretend PC made of WebAssembly and JavaScript, and all of that runs inside the sandbox your browser uses for any web site. There is no real Windows to infect, no real files to encrypt and no way onto your network. Ransomware can only ruin a disk that you were going to throw away.

1. Choose **Temporary machine** on the start page. It has an empty disk and keeps nothing.
2. Drop the file in and run it. Look at the windows it opens, the files it leaves behind and the programs it starts. If it tries to load something from the web, Simdows blocks that and names the host.
3. Close the tab. That machine is gone.

Please keep a few things in mind:

- **Quiet doesn't mean harmless.** Malware may notice that this isn't a normal PC, wait for a server it can't reach, or simply need something Simdows doesn't have. Simdows doesn't scan for viruses either.
- **Don't take files back out.** What you export from the pretend PC is as dangerous as it was before. Programs can also put text on your clipboard, so don't paste it anywhere afterwards.
- **It's a young project.** Nobody has audited it, and no sandbox is perfect. Keep your browser up to date. For serious malware analysis, use a separate machine made for it; Simdows is for the quick look before that.
- **Mind the original.** The file on your own disk is still the real thing. Don't double-click it there.

## What doesn't work

Quite a lot, and it's better to know before you try:

- **32-bit programs only.** No 64-bit programs, and no 16-bit ones from the Windows 3.1 days.
- **Windows XP SP3 is the goal.** Programs that need Windows Vista or later are refused with an explanation.
- **No .NET**, drivers, services, or copy protection that wants a driver.
- **No real networking.** Browsers don't offer raw connections, so online play, e-mail programs and web browsers won't get anywhere. HTTP to hosts you allow is the one exception.
- **Microsoft's runtime libraries are not included.** If a program asks for something like `mfc42.dll` or `msvcp100.dll`, install the matching package inside Simdows, as you would have on a PC. The [Visual C++ packages from version 6 to 2015](docs/compatibility.md) install.
- **One processor core per environment**, and heavy programs run slower than on real hardware. Eclipse needs about 20 seconds to start.
- **A desktop computer with a current browser** is best. Nearly all testing so far was in Edge on Windows. Chrome should behave the same; Firefox and Safari need your reports.

This is a testing release. Some programs will crash, and some will draw things in strange places. The [compatibility page](docs/compatibility.md) lists what was tried and how it went. If yours doesn't work, [please tell us](https://github.com/coeurnix/simdows/issues) which program and version it is, where to get it, and what the message says.

## Put a program in your page

```html
<script type="module" src="simdows.js"></script>
<simdows-os src="barrage.json" style="width:800px;height:600px"></simdows-os>
```

```json
{
  "name": "Barrage", "mode": "fullscreen",
  "files": [{ "path": "C:\\Games", "url": "barrage.zip", "unzip": true }],
  "start": ["C:\\Games\\barrage.exe"]
}
```

Your page can write files, start programs, read what they print and save the disk. [Here is a page](https://simdows.coeurnix.workers.dev/embed) that puts a Windows C compiler behind a text box, and [here is the guide](docs/embedding.md).

## Work on Simdows itself

You only need this part to change Simdows. It takes Node 20 or later, and Rust with the `wasm32-unknown-unknown` target.

```
npm install
npm run build      # writes dist/
npm run serve      # serves dist/ on this computer
npm test           # compares with output recorded on Windows
```

`npm run test:browser` adds graphics, sound and the desktop, in headless Edge or Chrome. `npm run test:arity` checks the argument count of every exported function (needs `pip install ziglang`), `npm run bench` compares the speed with the same programs run natively, and `npm run package` builds the release ZIP. [Architecture](docs/architecture.md) explains how the pieces fit together, [Contributing](CONTRIBUTING.md) says what a change needs, and [`demos/`](demos) has everything behind the demo site.

The whole thing is about 0.5 MB to download, compressed, and it was written from public documentation and by watching what real Windows does. It contains no code from Windows, other emulators or compatibility layers. The one thing in it that comes from Microsoft is four of its public root certificates, so that installers can check their signatures.

## About

The initial development was done with Opus 5.6, over two days at Christmas. That shows in both directions: more works than anyone would expect, and there are surely plenty of rough edges nobody has bumped into yet. Help is very welcome.

Simdows is free software under the [MIT license](LICENSE), by Coeurnix. The programs in the demos belong to their authors and keep [their own licenses](demos/sources.mjs). "Windows" is a trademark of Microsoft; Simdows is not affiliated with or endorsed by Microsoft. You need the right to use the programs you run in it.

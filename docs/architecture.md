# Architecture

"Emulate only what must be emulated; execute everything else directly."

```
page        <simdows-os>            window frames, desktop, input, audio output, embedding API   src/host
worker      kernel + API libraries  processes, files, registry, windows, Win32 in JavaScript      src/kernel
            core.wasm per process   x86 decoder, interpreter, translator, pixel routines          core/src
            generated WebAssembly   one module per hot region of guest code
```

**Memory.** Each guest process has its own `core.wasm` instance and its own `WebAssembly.Memory`. A guest address is the offset in that memory, so translated loads and stores are single WebAssembly instructions. A process cannot name memory outside its own.

**Running code.** Code starts in the interpreter. A block that runs often becomes the entry of a region: the translator follows its control flow, keeps registers in WebAssembly locals, evaluates flags only where something reads them, and emits one module. Code in writable memory carries a byte check at region entry, and a region there ends at a near jump to another page, because packers write the code they are about to jump to. It also ends after a store to a nearby fixed address: some hand-written inner loops patch their own operands just before running.

**Calling the API.** Imports point at small addresses that the core recognises and hands to JavaScript. The number of parameters of the JavaScript function is the argument count, so a call needs no description. A function that calls back into the program, or waits, is a generator: it yields the guest call or a wait condition, and the scheduler resumes it later. `npm run test:arity` checks the counts.

**Threads** are switched by the kernel within one worker. There is no preemption inside an API function, so system code needs no locks.

**Bad arguments.** If an API function fails on what it was given, usually a NULL pointer, the call fails with that library's error value. The C runtime raises an access violation instead, as on Windows.

**Windows.** Each top-level window has a pixel surface in guest memory. GDI draws there in software and changed rectangles are sent to a canvas in the page. Frames and captions belong to the page. Direct3D, DirectDraw and OpenGL draw through WebGL2.

**Storage.** Files and registry are kept in memory and written to the browser's origin-private file system as one pack file of immutable blocks with two alternating indexes, so an interrupted write leaves the previous state intact. Snapshots and clones share blocks.

**Several tabs.** Each environment has its own folder in that file system and its own lock. A tab that opens an environment already running elsewhere can move it over, or open a temporary copy. Tabs with different environments do not affect each other. The choice of environment belongs to the tab, so a reload returns to the same one.

**Consoles.** `cmd.exe`, the batch interpreter and the usual command line tools are part of the kernel and share its file system and pipes. Every console window is its own session.

**COM between processes.** Interfaces that a type library or a registered proxy describes are marshalled by the kernel, which copies arguments between the two address spaces. Type libraries are read in both the MSFT and the older SLTG format.

**16-bit setup launchers.** Many InstallShield 3 and 5 packages start with a 16-bit program that only unpacks and starts a 32-bit one. `setup16.js` does that job directly; no 16-bit code runs.

**Packages** (`SIMDOWS1`, optionally gzipped) hold a JSON header with the configuration, followed by files and registry.

**Change sets** use the same format. When an environment has been prepared, `store.js` keeps that state as its base; it shares blocks with the live files, so only changed files take space. Saving the changes compares the live tree and registry with the base (`disk.js`) and writes new and changed entries plus the names of removed ones. The header holds a hash of what the base was made from, which is how a mismatch is noticed.

**Signatures.** `authenticode.js` checks the hash of a file, its signer, timestamp and certificate chain. Setup programs of Microsoft's runtime packages refuse to run when that fails. `roots.js` holds the four public root certificates they lead to.

## Why there is no hibernation

Saving the running programs, to continue after the tab was closed, was measured before deciding against it.

| Process | Address space | Not zero | Compressed | Time |
|---|---|---|---|---|
| Java 1.2.2 with a Swing window | 110 MB | 12.6 MB | 3.3 MB | 184 ms |
| Quake III demo | 106 MB | 11.6 MB | 1.2 MB | 221 ms |

Memory is therefore not the obstacle. The rest of the state is: a thread that waits is suspended inside a JavaScript generator, and JavaScript cannot store or restore one. Every waiting API function would have to become an explicit state machine, and every window, drawing object, COM object and GPU resource would need a stored form. That would add much code and slow down ordinary calls, for a feature that would break with each new version.

Instead, files and registry are saved continuously, the Sleep command stops all programs without using the processor while the tab stays open, closing a tab with running programs asks first, and the next start reopens the programs, folders and documents that were open.

## Layout

| Path | Contents |
|---|---|
| `core/src` | `decode`, `interp`, `simd`, `jit`, `raster` |
| `src/kernel` | process start (`boot`, `pe`), exceptions (`seh`), windows (`win`, `defproc`, `controls`), storage (`vfs`, `registry`, `store`), consoles (`console`, `cmd`), installers (`msi*`, `setup16`), built-in programs |
| `src/kernel/dll` | one file per library, more or less |
| `src/kernel/gl` | Direct3D, DirectDraw and OpenGL on WebGL2 |
| `src/host` | page side |
| `src/guest` | routines compiled to x86 because calling them there is faster than leaving translated code |
| `tests` | test programs in `src`, compiled into `bin`, expected output in `golden` |

## Tests

Most programs in `tests/src` print what they observe. Their output was recorded on Windows, on the development computer, and is compared line by line. That computer runs Windows 11, not XP, so differences between the two are not covered. Two goldens, `gdip` and `order`, are snapshots of Simdows because small deviations from Windows are accepted there. A third, `patch`, was written by hand from the documentation, because antivirus software stops that program on Windows. `tests/programs.mjs` says which.

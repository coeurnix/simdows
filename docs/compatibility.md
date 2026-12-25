# Compatibility

Simdows aims at programs that run on 32-bit Windows XP SP3 as an ordinary user. This page describes the public testing release.

## Programs tried

Each was run unmodified in headless Edge on one Windows 11 computer. Frame rates were measured there at 640 × 480 and are limited to 60 by the display. "Works" means it did what the note says, not that every feature was tried.

| Program | Result |
|---|---|
| Notepad++ 6, Notepad2, SumatraPDF 3.1.2, KeePass 1.20 | Work: open and show documents, or start with a full interface |
| 7-Zip, UPX, BusyBox, TinyCC, SQLite 3.11 shell, Bison 2.4.1 | Work from the command line |
| Python 2.7.18 (MSI) | Installs; files, threads, sockets, ctypes, subprocess, sqlite and Tkinter pass a test script |
| NSIS 3.10, Inno Setup and MSI installers | Install silently; the NSIS and Inno wizards also work page by page |
| MakeNSISW, PuTTY settings, VirtualDub 1.10 | Start; not explored further |
| Sun JDK 1.1.8, J2SDK 1.3.1 and JRE 1.2.2 | Install with their own InstallShield setups; Swing programs run, `javac` compiles |
| Eclipse SDK 2.1.3 on J2SDK 1.3.1 | Creates a project and a class, edits, compiles and runs it |
| Forte for Java CE 1.0 (NetBeans) | Installs with InstallShield 6 and starts to the full IDE |
| Half-Life: Uplink (demo) | Installs and plays, 60 frames per second (OpenGL) |
| Unreal Tournament demo | Installs; a match with computer opponents plays at 60 frames per second (Direct3D 7) |
| Quake III Arena demo | Plays, 54 frames per second (OpenGL) |
| Quake II demo | Starts and runs its recorded demo |
| Dwarf Fortress 0.34.11 | Intro, title and menus |
| Chocolate Doom 3 with Freedoom, Neverball 1.6 (OpenGL) | Playable |
| Cave Story, OpenTTD 1.4.4, LBarrage, ScummVM 1.9, DOSBox 0.74 | Start and show their title or first screen |
| PrBoom 2.5.0 | Starts; not tried with game data |
| Frhed 1.7.1 | Needs the Visual C++ 2005 runtime, which has to be added |
| NetHack 3.6.7, SciTE 5.5.9 | Refused with an explanation: built for Windows Vista or later |

## What is provided

- **Base:** processes, threads, fibers, synchronisation, memory, files, pipes, mailslots, consoles, structured and C++ exceptions, registry
- **Interface:** windows, dialogs, menus, common controls, rich edit, common dialogs, clipboard, drag and drop, COM and OLE basics
- **Drawing and media:** GDI, GDI+, DirectDraw, Direct3D 7, 8 and 9 with shaders, OpenGL 1.x with common extensions, DirectSound, waveOut, MIDI, MCI, DirectInput and joysticks
- **Setup:** MSI packages, INF files, cabinet reading, self-extracting installers
- **C runtimes:** `msvcrt`, the C part of the Visual C++ 7 to 14 runtimes, and the string classes of `msvcp60`

## Known limits

**Will not run**
- .NET, 16-bit, 64-bit and Windows Vista or later programs. The 16-bit launchers of InstallShield 3 and 5 setups are the exception: Simdows replaces them
- Drivers, services and copy protection that installs a driver

**Needs files you add yourself.** Simdows does not ship Microsoft's redistributable libraries: `mfc42` and later, `msvcp70` to `msvcp140`, `d3dx9`, XAudio2, XInput. Install the vendor's package inside Simdows or copy the DLL next to the program. The error message names what is missing.

**Behaves differently**
- Calls from another thread take effect only at API calls or time slices: all threads of a program share one core.
- x87 arithmetic uses 64-bit precision, not 80-bit.
- Translated code does not check page protection on each access. Reads from unmapped low addresses may return data instead of raising an access violation, so programs that rely on guard pages or write-protected memory faults may misbehave.
- Memory per program is limited to 2047 MB.
- OpenGL evaluators (`glEvalMesh`, `glEvalCoord`) draw nothing.
- GDI world transforms with rotation, and recording of GDI+ metafiles, are missing.
- `msvcp60` has no iostreams.
- Cabinets can be read but not created.
- Windows Installer: script custom actions are skipped; transforms and patches are not supported.
- Signature checks compare the file digest only; the certificate chain is not validated.
- Networking is limited to HTTP through `wininet` and `urlmon`, to hosts you allow. The browser's cross-origin rules apply.

## Reporting a problem

When a program needs a function Simdows lacks, the message names it. Add `?debug` to the address to log every unresolved import to the browser console. Please include the program's name and version, where to get it, and that message.

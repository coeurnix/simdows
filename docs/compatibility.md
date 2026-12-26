# Compatibility

Simdows aims at programs that run on 32-bit Windows XP SP3 as an ordinary user. This page describes the public testing release.

## Programs tried

Each was run unmodified in headless Edge on one Windows 11 computer. Frame rates were measured there at 640 × 480 and are limited to 60 by the display. "Works" means it did what the note says, not that every feature was tried.

| Program | Result |
|---|---|
| Notepad++ 6, Notepad2, SumatraPDF 3.1.2, KeePass 1.20 | Work: open and show documents, or start with a full interface |
| 7-Zip, UPX, BusyBox, TinyCC, SQLite 3.11 shell, Bison 2.4.1 | Work from the command line |
| Python 2.7.18 (MSI) | Installs; files, threads, sockets, ctypes, subprocess, sqlite and Tkinter pass a test script |
| Dev-C++ 4.9.9.2 with GCC 3.4.2 | Installs with its wizard; the editor works, compiles C++ and projects, and runs the result |
| Code::Blocks 8.02 | Installs, finds its compiler and starts; not explored further |
| Celestia 1.3.2 (OpenGL) | Installs and shows the Earth; not explored further |
| WinMerge 2.6.12 and 2.12.4 (MFC) | Install and start |
| WinDirStat 1.1.2, Miranda IM 0.10.73, eMule 0.46a | Install and start. The latter two have no network to talk to |
| HijackThis 2.0.4 (Visual Basic 6) | Scans and opens its log |
| NSIS 3.10, Inno Setup and MSI installers | Install silently; the NSIS and Inno wizards also work page by page |
| MakeNSISW, PuTTY settings, VirtualDub 1.10 | Start; not explored further |
| Sun JDK 1.1.8, J2SDK 1.3.1 and JRE 1.2.2 | Install with their own InstallShield setups; Swing programs run, `javac` compiles |
| Eclipse SDK 2.1.3 on J2SDK 1.3.1 | Creates a project and a class, edits, compiles and runs it |
| Eclipse 3.7.2 with Java tools on OpenJDK 7 (Zulu) | Starts in about 20 seconds; editing, building and running a Swing program work. Needs `"memory": 1024` |
| NetBeans IDE 7.0.1 on OpenJDK 7 (Zulu) | Starts in about 35 seconds; the form designer works, and a sample project compiles and runs. Needs `"memory": 1024` |
| Blender 2.49b | Loads a scene from a Python script and renders it with shadows in seconds; exporting AVI files is not supported |
| Fractint for Windows 21.00 beta 5 | Installs from its MSI package; drawing, zooming, menus and color cycling work |
| GIMP 2.6.12 | Installs and opens its windows, but is not usable yet: the menu bar is missing and one plug-in crashes |
| Forte for Java CE 1.0 (NetBeans) | Installs with InstallShield 6 and starts to the full IDE. Its console shows two `NullPointerException`s from window activation at start; cause not yet known |
| Half-Life: Uplink (demo) | Installs and plays, 60 frames per second (OpenGL) |
| Unreal Tournament demo | Installs; a match with computer opponents plays at 60 frames per second (Direct3D 7) |
| Quake III Arena demo | Installs with its wizard and plays, 54 frames per second (OpenGL) |
| Quake II demo | Starts and runs its recorded demo |
| LÖVE 0.10.2 (OpenGL 2.1) | Runs a small game with sound |
| Dwarf Fortress 0.34.11 | Intro, title and menus, creates a world, also on an installed Visual C++ 2010 runtime |
| Python 3.4.4 (MSI) | Installs; sqlite, hashlib and ctypes work |
| Ditto 3.20 and 3.24 (MFC 2010 and 2015) | Start in the notification area; not explored further |
| Chocolate Doom 3 with Freedoom, Neverball 1.6 (OpenGL) | Playable |
| LBarrage 1.0.5, ScummVM 1.9 with Beneath a Steel Sky, Simon Tatham's Puzzles (2014) | Playable; tried for minutes, not played through |
| Cave Story, OpenTTD 1.4.4, DOSBox 0.74 | Start and show their title or first screen |
| PrBoom 2.5.0 | Starts; not tried with game data |
| Frhed 1.7.1 | Starts once the Visual C++ 2005 runtime is installed |
| NetHack 3.6.7, SciTE 5.5.9 | Refused with an explanation: built for Windows Vista or later |

## What is provided

- **Base:** processes, threads, fibers, synchronisation, memory, files, pipes, mailslots, consoles, structured and C++ exceptions, registry
- **Interface:** windows, dialogs, menus, common controls, rich edit, common dialogs, clipboard, drag and drop, COM and OLE basics
- **Drawing and media:** GDI, GDI+, DirectDraw, Direct3D 7, 8 and 9 with shaders, OpenGL 2.1 with GLSL 1.20 and common extensions, DirectSound, waveOut, MIDI, MCI, DirectInput and joysticks
- **Text:** Uniscribe with right-to-left layout and line breaking; Arabic letters are not joined
- **Setup:** MSI packages, INF files, cabinet reading, self-extracting installers, side-by-side assemblies
- **XML:** the MSXML 3 and 6 document objects with XPath, without XSLT, SAX and XMLHTTP
- **C runtimes:** `msvcrt`, the C part of the Visual C++ 7 to 14 runtimes, and the string classes of `msvcp60`

## Known limits

**Will not run**
- .NET, 16-bit, 64-bit and Windows Vista or later programs. The 16-bit launchers of InstallShield 3 and 5 setups are the exception: Simdows replaces them
- Drivers, services and copy protection that installs a driver

**Needs files you add yourself.** Simdows does not ship Microsoft's redistributable libraries: `mfc42` and later, `msvcp70` to `msvcp140`, `d3dx9`, XAudio2, XInput. Install the vendor's package inside Simdows or copy the DLL next to the program. The error message names what is missing.

| Package | Result |
|---|---|
| Visual Basic 6 SP6, Visual C++ 6, 2005, 2008, 2010, 2012, 2013 and 2015 runtimes | Install with their own setup |
| DirectX June 2010 | Unpack, then run `DXSETUP.exe /silent`: installs. Of its libraries, only their presence was checked |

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
- Signature checks cover the file, the signer, the timestamp and every link of the certificate chain. Simdows contains only four public roots of Microsoft; a sound signature that ends at another root is accepted by `WinVerifyTrust`, while the chain functions report the root as unknown. Revocation is not checked.
- Networking is limited to HTTP through `wininet` and `urlmon`, to hosts you allow. The browser's cross-origin rules apply.

## Reporting a problem

When a program needs a function Simdows lacks, the message names it. Add `?debug` to the address to log every unresolved import to the browser console. Please include the program's name and version, where to get it, and that message.

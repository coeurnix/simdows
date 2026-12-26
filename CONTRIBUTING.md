# Contributing

Reports of programs that fail are as useful as code. Use the issue template, and check the [known limits](docs/compatibility.md#known-limits) first.

## One firm rule about sources

Simdows is an original implementation, and it has to stay one. Contributions may be based on public documentation, published headers and interface definitions, file format descriptions, and what programs can be observed to do.

They must not be based on:

- source code or disassembly of Windows, leaked or otherwise,
- source code of other emulators or compatibility layers, such as Wine or ReactOS,
- files copied from Windows or from a Microsoft redistributable. (The four public root certificates in `src/kernel/roots.js` are the only exception.)

Please don't attach commercial programs to issues. A link or a name and version is enough.

## Setting up

You need Node 20 or later, and Rust with the `wasm32-unknown-unknown` target.

```
npm install
npm run build -- --dev     # readable output with source maps
npm run serve
```

After a change to JavaScript only, `node tools/build.mjs --dev --js` skips Rust. Open the page with `?debug` to see unresolved imports in the browser console.

[Architecture](docs/architecture.md) explains how the parts fit together. Adding an API function usually means adding one method to the file for its library in `src/kernel/dll`; the number of its parameters is the argument count that the program expects.

## Before a pull request

1. `npm test` passes, and `npm run test:browser` if you touched graphics, audio or the page.
2. `npm run test:arity` passes if you added API functions. It needs `pip install ziglang`.
3. New behaviour has a test. For Windows behaviour, extend a program in `tests/src`, compile it into `tests/bin`, and record the expected output on Windows:

   ```
   python -m ziglang cc -target x86-windows-gnu -mcpu=i686 -O1 -s -w -o tests/bin/sys.exe tests/src/sys.c -lgdi32 -luser32
   node tests/run.mjs --record sys.exe
   ```

4. The build has not grown more than the feature is worth. `npm run build` prints compressed sizes.

## Security

A program in Simdows must not reach files, network hosts or page content that the visitor did not grant. If you find a way around that, please use GitHub's private vulnerability reporting instead of a public issue.

Contributions are accepted under the [MIT license](LICENSE).

/**
 * Preloaded with `node --import` before the tests run. VS Code provides the
 * `vscode` module only inside the extension host, so this points the bare
 * specifier at the fake in `./vscode.js`.
 */

import {registerHooks} from "node:module"

const fakeVscode = new URL("./vscode.js", import.meta.url).href

registerHooks({
  resolve(specifier, context, nextResolve) {
    if(specifier === "vscode")
      return {url: fakeVscode, format: "module", shortCircuit: true}

    return nextResolve(specifier, context)
  },
})

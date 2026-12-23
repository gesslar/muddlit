import {describe, it, before, after, beforeEach, afterEach} from "node:test"
import assert from "node:assert/strict"
import {spawnSync} from "node:child_process"
import {existsSync, readFileSync, rmSync, writeFileSync} from "node:fs"
import {createRequire} from "node:module"
import {fileURLToPath} from "node:url"

import {commands} from "vscode"

import {fake} from "../helpers/vscode.js"
import {mockConsole, mockKill} from "../helpers/util.js"

/**
 * Builds the extension the way `npm run build:dev` does, then loads it the
 * way VS Code does: by requiring the CommonJS file that package.json's "main"
 * names and calling its activate().
 */

const root = fileURLToPath(new URL("../../", import.meta.url))
const require = createRequire(import.meta.url)
const manifest = require("../../package.json")
const outputs = ["src/extension.mjs", "src/extension.mjs.map"]
  .map(file => fileURLToPath(new URL(`../../${file}`, import.meta.url)))

describe("the built extension", () => {
  /** @type {Map<string, Buffer?>} */
  const previous = new Map()

  /** @type {{activate: Function, deactivate: Function}} */
  let entry

  before(() => {
    // The build writes into src/. Remember what was there so that running
    // the tests leaves the working tree as it found it.
    for(const file of outputs)
      previous.set(file, existsSync(file) ? readFileSync(file) : null)

    const build = spawnSync(process.execPath, ["esbuild.config.js"], {
      cwd: root,
      encoding: "utf8",
    })

    assert.equal(build.status, 0, build.stderr)

    entry = require(`../../${manifest.main}`)
  })

  after(() => {
    for(const [file, content] of previous) {
      if(content)
        writeFileSync(file, content)
      else
        rmSync(file, {force: true})
    }
  })

  beforeEach(t => {
    fake.reset()
    mockConsole(t)
    mockKill(t)
  })

  afterEach(() => fake.reset())

  it("exports activate and deactivate", () => {
    assert.deepEqual(Object.keys(entry).sort(), ["activate", "deactivate"])
    assert.equal(typeof entry.activate, "function")
    assert.equal(typeof entry.deactivate, "function")
  })

  it("deactivates quietly when it was never activated", async() => {
    assert.equal(await entry.deactivate(), undefined)
  })

  it("registers every contributed command on activation", async() => {
    const context = {subscriptions: []}

    await entry.activate(context)

    assert.deepEqual(
      fake.commandIds.sort(),
      manifest.contributes.commands.map(c => c.command).sort()
    )
    assert.equal(context.subscriptions.length, fake.commandIds.length)
  })

  it("runs muddy when its build command is executed", async() => {
    await entry.activate({subscriptions: []})
    await commands.executeCommand("muddlit.build")

    assert.deepEqual(
      fake.terminals.map(t => [t.name, t.sent]),
      [["muddy Build", ["npx -y @gesslar/muddy"]]]
    )
    assert.deepEqual(fake.info, ["Building with muddy..."])
  })

  it("stops a watch through its stop command", async() => {
    await entry.activate({subscriptions: []})
    await commands.executeCommand("muddlit.watch")
    await commands.executeCommand("muddlit.stop")

    assert.deepEqual(process.kill.mock.calls[0].arguments, [4242, "SIGTERM"])
    assert.equal(fake.info.at(-1), "Build process stopped.")
  })

  it("deactivates after activation", async() => {
    await entry.activate({subscriptions: []})

    assert.equal(await entry.deactivate(), undefined)
  })
})

import {describe, it, beforeEach, afterEach} from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"

import {commands} from "vscode"
import {Glog} from "@gesslar/toolkit"

import Muddlit from "../../src/Muddlit.js"
import {fake} from "../helpers/vscode.js"
import {mockConsole, mockKill} from "../helpers/util.js"

const manifest = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8")
)
const contributed = manifest.contributes.commands.map(c => c.command)

describe("Muddlit", () => {
  /** @type {{subscriptions: Array<{dispose: Function}>}} */
  let context

  /** @type {Muddlit} */
  let extension

  beforeEach(t => {
    fake.reset()
    mockConsole(t)
    mockKill(t)

    context = {subscriptions: []}
    extension = new Muddlit()
  })

  // Closing the terminals also ends whatever build a test left running.
  afterEach(() => fake.reset())

  const sent = () => fake.terminals.flatMap(t => t.sent)

  describe("activate", () => {
    it("registers the build, watch, generate and stop commands", async() => {
      await extension.activate(context)

      assert.deepEqual(fake.commandIds.sort(), [
        "muddlit.build",
        "muddlit.generate",
        "muddlit.stop",
        "muddlit.watch",
      ])
    })

    it("registers every command the manifest contributes", async() => {
      await extension.activate(context)

      assert.deepEqual(fake.commandIds.sort(), [...contributed].sort())
    })

    it("hands each registration to the context for disposal", async() => {
      await extension.activate(context)

      assert.equal(context.subscriptions.length, 4)

      for(const subscription of context.subscriptions)
        assert.equal(typeof subscription.dispose, "function")
    })

    it("unregisters the commands when the subscriptions are disposed", async() => {
      await extension.activate(context)

      for(const subscription of context.subscriptions)
        subscription.dispose()

      assert.deepEqual(fake.commandIds, [])
    })

    it("starts nothing on its own", async() => {
      await extension.activate(context)

      assert.equal(fake.terminals.length, 0)
      assert.deepEqual(fake.info, [])
    })

    it("sets the log level and prefix", async t => {
      const level = t.mock.method(Glog, "setLogLevel")
      const prefix = t.mock.method(Glog, "setLogPrefix")

      await extension.activate(context)

      assert.deepEqual(level.mock.calls[0].arguments, [5])
      assert.deepEqual(prefix.mock.calls[0].arguments, ["[MUDDLIT]"])
    })
  })

  describe("commands", () => {
    beforeEach(async() => await extension.activate(context))

    it("muddlit.build builds with muddy", async() => {
      await commands.executeCommand("muddlit.build")

      assert.deepEqual(sent(), ["npx -y @gesslar/muddy"])
      assert.deepEqual(fake.info, ["Building with muddy..."])
    })

    it("muddlit.watch builds in watch mode", async() => {
      await commands.executeCommand("muddlit.watch")

      assert.deepEqual(sent(), ["npx -y @gesslar/muddy -w"])
      assert.deepEqual(fake.info, ["Building with muddy in watch mode..."])
    })

    it("muddlit.generate generates a project", async() => {
      await commands.executeCommand("muddlit.generate")

      assert.deepEqual(sent(), ["npx -y @gesslar/muddy --generate"])
      assert.deepEqual(fake.info, ["Generating muddy project..."])
    })

    it("muddlit.stop stops a running watch", async() => {
      await commands.executeCommand("muddlit.watch")
      await commands.executeCommand("muddlit.stop")

      assert.equal(process.kill.mock.callCount(), 1)
      assert.deepEqual(process.kill.mock.calls[0].arguments, [4242, "SIGTERM"])
      assert.equal(fake.info.at(-1), "Build process stopped.")
    })

    it("muddlit.stop does nothing when nothing is running", async() => {
      await commands.executeCommand("muddlit.stop")

      assert.equal(process.kill.mock.callCount(), 0)
      assert.deepEqual(fake.info, [])
      assert.deepEqual(fake.errors, [])
    })

    it("a second command while one is running reports a busy terminal", async() => {
      await commands.executeCommand("muddlit.watch")
      await commands.executeCommand("muddlit.build")

      assert.deepEqual(fake.errors, ["Terminal is already busy."])
      assert.deepEqual(sent(), ["npx -y @gesslar/muddy -w"])
    })

    it("build, stop, then generate run one after another", async() => {
      await commands.executeCommand("muddlit.watch")
      await commands.executeCommand("muddlit.stop")
      await commands.executeCommand("muddlit.generate")

      assert.deepEqual(sent(), [
        "npx -y @gesslar/muddy -w",
        "npx -y @gesslar/muddy --generate",
      ])
      assert.deepEqual(fake.errors, [])
    })
  })

  describe("deactivate", () => {
    it("resolves", async() => {
      assert.equal(await extension.deactivate(), undefined)
    })

    it("resolves after activation too", async() => {
      await extension.activate(context)

      assert.equal(await extension.deactivate(), undefined)
    })
  })
})

import {describe, it, beforeEach, afterEach} from "node:test"
import assert from "node:assert/strict"

import {fake} from "../helpers/vscode.js"
import {errno, freshImport, mockConsole, mockKill} from "../helpers/util.js"

const TERMINAL = "muddy Build"
const context = {subscriptions: []}

describe("Builder", () => {
  /** @type {typeof import("../../src/Builder.js").default} */
  let Builder

  /** @type {ReturnType<typeof mockConsole>} */
  let terminalLog

  beforeEach(async t => {
    fake.reset()
    terminalLog = mockConsole(t)

    // Builder keeps its current process in static state, so each test gets
    // its own copy of the class.
    Builder = (await freshImport("Builder.js")).default
  })

  afterEach(() => fake.reset())

  const terminal = () => fake.terminals.find(t => t.name === TERMINAL)

  describe("build", () => {
    it("runs muddy through npx in the \"muddy Build\" terminal", async() => {
      await Builder.build(context)

      assert.equal(fake.created.length, 1)
      assert.equal(fake.created[0].name, TERMINAL)
      assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy"])
    })

    it("announces the build", async() => {
      await Builder.build(context)

      assert.deepEqual(fake.info, ["Building with muddy..."])
      assert.deepEqual(fake.errors, [])
    })

    it("treats an explicit null type as a plain build", async() => {
      await Builder.build(context, null)

      assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy"])
      assert.deepEqual(fake.info, ["Building with muddy..."])
    })

    it("treats an undefined type as a plain build", async() => {
      await Builder.build(context, undefined)

      assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy"])
    })

    it("runs muddy with -w for the watch type", async() => {
      await Builder.build(context, "watch")

      assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy -w"])
      assert.deepEqual(fake.info, ["Building with muddy in watch mode..."])
    })

    it("runs muddy with --generate for the generate type", async() => {
      await Builder.build(context, "generate")

      assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy --generate"])
      assert.deepEqual(fake.info, ["Generating muddy project..."])
    })

    it("writes its messages to the console as well", async() => {
      await Builder.build(context)

      assert.equal(terminalLog.info.callCount(), 1)
      assert.deepEqual(
        terminalLog.info.calls[0].arguments,
        ["Building with muddy..."]
      )
      assert.equal(terminalLog.error.callCount(), 0)
    })

    it("works without a context", async() => {
      await Builder.build()

      assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy"])
    })

    for(const type of ["build", "WATCH", "", 0, false, {}]) {
      it(`rejects the build type ${JSON.stringify(type)}`, async() => {
        await assert.rejects(
          Builder.build(context, type),
          /Invalid build type/
        )

        assert.equal(fake.terminals.length, 0)
        assert.deepEqual(fake.info, [])
        assert.deepEqual(fake.errors, [])
      })
    }

    it("reuses an open \"muddy Build\" terminal", async() => {
      const existing = fake.addTerminal(TERMINAL)

      await Builder.build(context)

      assert.equal(fake.created.length, 0)
      assert.deepEqual(existing.sent, ["npx -y @gesslar/muddy"])
    })

    describe("while a build is running", () => {
      it("reports that the terminal is busy", async() => {
        await Builder.build(context, "watch")
        await Builder.build(context)

        assert.deepEqual(fake.errors, ["Terminal is already busy."])
        assert.deepEqual(
          terminalLog.error.calls[0].arguments,
          ["Terminal is already busy."]
        )
      })

      it("starts nothing new", async() => {
        await Builder.build(context, "watch")
        await Builder.build(context)
        await Builder.build(context, "generate")

        assert.equal(fake.created.length, 1)
        assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy -w"])
        assert.deepEqual(fake.info, ["Building with muddy in watch mode..."])
      })
    })

    describe("after the previous build", () => {
      it("builds again in the same terminal once the command finishes", async() => {
        await Builder.build(context)
        fake.endExecution(terminal(), 0)
        await Builder.build(context, "watch")

        assert.equal(fake.created.length, 1)
        assert.deepEqual(terminal().sent, [
          "npx -y @gesslar/muddy",
          "npx -y @gesslar/muddy -w",
        ])
        assert.deepEqual(fake.errors, [])
      })

      it("builds again after a failed command", async() => {
        await Builder.build(context)
        fake.endExecution(terminal(), 1)
        await Builder.build(context)

        assert.equal(terminal().sent.length, 2)
        assert.deepEqual(fake.errors, [])
      })

      it("builds in a new terminal once the old one is closed", async() => {
        await Builder.build(context)
        fake.closeTerminal(terminal())
        await Builder.build(context)

        assert.equal(fake.created.length, 2)
        assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy"])
        assert.deepEqual(fake.errors, [])
      })
    })

    describe("when the terminal cannot be started", () => {
      it("reports the failure", async() => {
        fake.failCreateTerminal(new Error("no terminals today"))

        await Builder.build(context)

        assert.deepEqual(
          fake.errors,
          ["Failed to start muddy: no terminals today"]
        )
        assert.equal(terminalLog.error.callCount(), 1)
      })

      it("can build again once the cause is gone", async() => {
        fake.failCreateTerminal(new Error("no terminals today"))
        await Builder.build(context)

        fake.failCreateTerminal(null)
        await Builder.build(context)

        assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy"])
        assert.equal(fake.errors.length, 1)
      })

      it("reports each failure when two builds fail at once", async() => {
        fake.failCreateTerminal(new Error("no terminals today"))

        await Promise.all([Builder.build(context), Builder.build(context)])

        assert.deepEqual(fake.errors, [
          "Failed to start muddy: no terminals today",
          "Failed to start muddy: no terminals today",
        ])
        assert.equal(fake.listenerCount, 0)
      })
    })
  })

  describe("terminal event subscriptions", () => {
    it("holds one pair while a build runs", async() => {
      await Builder.build(context)

      assert.equal(fake.listenerCount, 2)
    })

    it("still holds one pair after many builds in the same terminal", async() => {
      for(const type of [null, "watch", "generate", null, null]) {
        await Builder.build(context, type)
        fake.endExecution(terminal(), 0)
      }

      await Builder.build(context)

      assert.equal(terminal().sent.length, 6)
      assert.equal(fake.listenerCount, 2)
    })

    it("holds none once the terminal is closed", async() => {
      await Builder.build(context)
      fake.endExecution(terminal(), 0)
      await Builder.build(context)
      fake.closeTerminal(terminal())

      assert.equal(fake.listenerCount, 0)
    })

    it("holds none after a stop", async t => {
      mockKill(t)

      await Builder.watch(context)
      await Builder.stop(context)

      assert.equal(fake.listenerCount, 0)
    })

    it("holds none after a stop that could not signal the process", async t => {
      mockKill(t, () => {
        throw errno("EPERM")
      })

      await Builder.watch(context)
      await Builder.stop(context)

      assert.equal(fake.listenerCount, 0)
    })

    it("holds none after a build that could not start", async() => {
      fake.failCreateTerminal(new Error("no terminals today"))

      await Builder.build(context)

      assert.equal(fake.listenerCount, 0)
    })

    it("holds none after a stop that arrives while the terminal is starting", async t => {
      mockKill(t)

      const shell = Promise.withResolvers()

      fake.addTerminal(TERMINAL, shell.promise)

      const building = Builder.watch(context)

      await Builder.stop(context)
      shell.resolve(4242)
      await building

      assert.equal(fake.listenerCount, 0)
    })
  })

  describe("watch", () => {
    it("builds in watch mode", async() => {
      await Builder.watch(context)

      assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy -w"])
      assert.deepEqual(fake.info, ["Building with muddy in watch mode..."])
    })

    it("reports a busy terminal like build does", async() => {
      await Builder.watch(context)
      await Builder.watch(context)

      assert.deepEqual(fake.errors, ["Terminal is already busy."])
    })
  })

  describe("generate", () => {
    it("generates a project", async() => {
      await Builder.generate(context)

      assert.deepEqual(terminal().sent, ["npx -y @gesslar/muddy --generate"])
      assert.deepEqual(fake.info, ["Generating muddy project..."])
    })
  })

  describe("stop", () => {
    it("does nothing when no build was started", async t => {
      const kill = mockKill(t)

      await Builder.stop(context)

      assert.equal(kill.callCount(), 0)
      assert.deepEqual(fake.info, [])
      assert.deepEqual(fake.errors, [])
    })

    it("does nothing once the command has finished", async t => {
      const kill = mockKill(t)

      await Builder.build(context)
      fake.endExecution(terminal(), 0)
      await Builder.stop(context)

      assert.equal(kill.callCount(), 0)
      assert.deepEqual(fake.info, ["Building with muddy..."])
    })

    it("does nothing once the terminal has been closed", async t => {
      const kill = mockKill(t)

      await Builder.watch(context)
      fake.closeTerminal(terminal())
      await Builder.stop(context)

      assert.equal(kill.callCount(), 0)
      assert.deepEqual(fake.info, ["Building with muddy in watch mode..."])
    })

    it("sends SIGTERM to the running terminal's process", async t => {
      const kill = mockKill(t)

      fake.setNextProcessId(31337)
      await Builder.watch(context)
      await Builder.stop(context)

      assert.equal(kill.callCount(), 1)
      assert.deepEqual(kill.calls[0].arguments, [31337, "SIGTERM"])
    })

    it("announces that the build stopped", async t => {
      mockKill(t)

      await Builder.watch(context)
      await Builder.stop(context)

      assert.deepEqual(fake.info, [
        "Building with muddy in watch mode...",
        "Build process stopped.",
      ])
      assert.deepEqual(fake.errors, [])
    })

    it("stops only once when called twice", async t => {
      const kill = mockKill(t)

      await Builder.watch(context)
      await Builder.stop(context)
      await Builder.stop(context)

      assert.equal(kill.callCount(), 1)
      assert.equal(fake.info.filter(m => m === "Build process stopped.").length, 1)
    })

    it("lets the next build start in the same terminal", async t => {
      mockKill(t)

      await Builder.watch(context)
      await Builder.stop(context)
      await Builder.build(context)

      assert.equal(fake.created.length, 1)
      assert.deepEqual(terminal().sent, [
        "npx -y @gesslar/muddy -w",
        "npx -y @gesslar/muddy",
      ])
      assert.deepEqual(fake.errors, [])
    })

    it("keeps track of a build that starts while the stop is finishing", async t => {
      mockKill(t)

      await Builder.watch(context)
      await Promise.all([Builder.stop(context), Builder.build(context)])
      await Builder.build(context)

      assert.deepEqual(fake.errors, ["Terminal is already busy."])
      assert.equal(fake.listenerCount, 2)
    })

    it("counts an already-gone process as stopped", async t => {
      mockKill(t, () => {
        throw errno("ESRCH")
      })

      await Builder.watch(context)
      await Builder.stop(context)

      assert.equal(fake.info.at(-1), "Build process stopped.")
      assert.deepEqual(fake.errors, [])
    })

    describe("when the process cannot be signalled", () => {
      it("reports the failure", async t => {
        mockKill(t, () => {
          throw errno("EPERM")
        })

        await Builder.watch(context)
        await Builder.stop(context)

        assert.deepEqual(fake.errors, ["Failed to stop process: kill EPERM"])
        assert.equal(fake.info.includes("Build process stopped."), false)
      })

      it("lets go of the process, so a new build can start", async t => {
        mockKill(t, () => {
          throw errno("EPERM")
        })

        await Builder.watch(context)
        await Builder.stop(context)
        await Builder.build(context)

        assert.deepEqual(fake.errors, ["Failed to stop process: kill EPERM"])
        assert.equal(terminal().sent.length, 2)
      })

      it("reports each failure when two stops fail at once", async t => {
        mockKill(t, () => {
          throw errno("EPERM")
        })

        await Builder.watch(context)
        await Promise.all([Builder.stop(context), Builder.stop(context)])

        assert.deepEqual(fake.errors, [
          "Failed to stop process: kill EPERM",
          "Failed to stop process: kill EPERM",
        ])
        assert.equal(fake.listenerCount, 0)
      })
    })
  })
})

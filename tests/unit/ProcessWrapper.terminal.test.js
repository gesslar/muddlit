import {describe, it, beforeEach, afterEach} from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"

import ProcessWrapper from "../../src/ProcessWrapper.js"
import {fake} from "../helpers/vscode.js"
import {errno, mockKill} from "../helpers/util.js"

describe("ProcessWrapper (terminal mode)", () => {
  beforeEach(() => fake.reset())
  afterEach(() => fake.reset())

  const events = wrapper => {
    const seen = []

    wrapper.on("exit", (...args) => seen.push(args))

    return seen
  }

  describe("a new wrapper", () => {
    it("is an EventEmitter", () => {
      assert.ok(new ProcessWrapper({command: "x"}) instanceof EventEmitter)
    })

    it("is not running and has no pid or terminal", () => {
      const wrapper = new ProcessWrapper({command: "x"})

      assert.equal(wrapper.isRunning(), false)
      assert.equal(wrapper.getPid(), null)
      assert.equal(wrapper.getTerminal(), null)
    })

    it("touches no terminal until started", () => {
      new ProcessWrapper({command: "x", terminalName: "Idle"})

      assert.equal(fake.terminals.length, 0)
      assert.equal(fake.listenerCount, 0)
    })
  })

  describe("start", () => {
    it("uses a terminal by default, named \"Process\"", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      assert.equal(fake.created.length, 1)
      assert.equal(fake.created[0].name, "Process")
      assert.equal(wrapper.getTerminal(), fake.terminals[0])
    })

    it("falls back to \"Process\" for a null or empty terminal name", async() => {
      await new ProcessWrapper({command: "x", terminalName: null}).start()

      assert.equal(fake.created[0].name, "Process")

      fake.reset()
      await new ProcessWrapper({command: "x", terminalName: ""}).start()

      assert.equal(fake.created[0].name, "Process")
    })

    it("creates the terminal with the given name, cwd and env", async() => {
      const env = {NODE_ENV: "development"}
      const wrapper = new ProcessWrapper({
        command: "x",
        terminalName: "Build Watcher",
        cwd: "/some/where",
        env,
      })

      await wrapper.start()

      assert.deepEqual(fake.created, [
        {name: "Build Watcher", cwd: "/some/where", env},
      ])
    })

    it("shows the terminal without taking focus", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      assert.deepEqual(wrapper.getTerminal().shown, [true])
    })

    it("sends the command and its arguments as one line", async() => {
      const wrapper = new ProcessWrapper({
        command: "npm",
        args: ["run", "watch"],
      })

      await wrapper.start()

      assert.deepEqual(wrapper.getTerminal().sent, ["npm run watch"])
    })

    it("sends the bare command when there are no arguments", async() => {
      const wrapper = new ProcessWrapper({command: "make"})

      await wrapper.start()

      assert.deepEqual(wrapper.getTerminal().sent, ["make"])
    })

    it("reports the terminal's process id", async() => {
      fake.setNextProcessId(1234)

      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      assert.equal(wrapper.getPid(), 1234)
    })

    it("is running once started", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      assert.equal(wrapper.isRunning(), true)
    })

    it("reuses an open terminal with the same name", async() => {
      const existing = fake.addTerminal("Shared", 777)
      const wrapper = new ProcessWrapper({
        command: "x",
        terminalName: "Shared",
      })

      await wrapper.start()

      assert.equal(fake.created.length, 0)
      assert.equal(wrapper.getTerminal(), existing)
      assert.equal(wrapper.getPid(), 777)
      assert.deepEqual(existing.sent, ["x"])
    })

    it("creates its own terminal when only other names are open", async() => {
      const other = fake.addTerminal("Other")
      const wrapper = new ProcessWrapper({command: "x", terminalName: "Mine"})

      await wrapper.start()

      assert.equal(fake.created.length, 1)
      assert.notEqual(wrapper.getTerminal(), other)
      assert.deepEqual(other.sent, [])
    })

    it("rejects while already running", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      await assert.rejects(wrapper.start(), /Process is already running/)
      assert.deepEqual(wrapper.getTerminal().sent, ["x"])
    })

    it("rejects when the terminal cannot be created", async() => {
      fake.failCreateTerminal(new Error("no terminals today"))

      const wrapper = new ProcessWrapper({command: "x"})

      await assert.rejects(wrapper.start(), /no terminals today/)
      assert.equal(wrapper.isRunning(), false)
    })
  })

  describe("when the command finishes", () => {
    it("emits exit with the exit code", async() => {
      const wrapper = new ProcessWrapper({command: "x"})
      const exits = events(wrapper)

      await wrapper.start()
      fake.endExecution(wrapper.getTerminal(), 3)

      assert.deepEqual(exits, [[3]])
    })

    it("passes on an unknown exit code as undefined", async() => {
      const wrapper = new ProcessWrapper({command: "x"})
      const exits = events(wrapper)

      await wrapper.start()
      fake.endExecution(wrapper.getTerminal(), undefined)

      assert.deepEqual(exits, [[undefined]])
    })

    it("is no longer running but keeps its terminal and pid", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      const terminal = wrapper.getTerminal()

      fake.endExecution(terminal, 0)

      assert.equal(wrapper.isRunning(), false)
      assert.equal(wrapper.getTerminal(), terminal)
      assert.equal(wrapper.getPid(), 4242)
    })

    it("ignores commands finishing in other terminals", async() => {
      const other = fake.addTerminal("Other")
      const wrapper = new ProcessWrapper({command: "x", terminalName: "Mine"})
      const exits = events(wrapper)

      await wrapper.start()
      fake.endExecution(other, 0)

      assert.deepEqual(exits, [])
      assert.equal(wrapper.isRunning(), true)
    })

    it("can be started again in the same terminal", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      const terminal = wrapper.getTerminal()

      fake.endExecution(terminal, 0)
      await wrapper.start()

      assert.equal(wrapper.isRunning(), true)
      assert.equal(wrapper.getTerminal(), terminal)
      assert.equal(fake.created.length, 1)
      assert.deepEqual(terminal.sent, ["x", "x"])
    })

    it("emits exit once per run after being started again", async() => {
      const wrapper = new ProcessWrapper({command: "x"})
      const exits = events(wrapper)

      await wrapper.start()
      fake.endExecution(wrapper.getTerminal(), 0)
      await wrapper.start()
      fake.endExecution(wrapper.getTerminal(), 1)

      assert.deepEqual(exits, [[0], [1]])
    })

    it("keeps one pair of terminal subscriptions across restarts", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      fake.endExecution(wrapper.getTerminal(), 0)
      await wrapper.start()

      assert.equal(fake.listenerCount, 2)
    })
  })

  describe("when the terminal is closed", () => {
    it("emits exit with null", async() => {
      const wrapper = new ProcessWrapper({command: "x"})
      const exits = events(wrapper)

      await wrapper.start()
      fake.closeTerminal(wrapper.getTerminal())

      assert.deepEqual(exits, [[null]])
    })

    it("is no longer running and forgets its terminal and pid", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      fake.closeTerminal(wrapper.getTerminal())

      assert.equal(wrapper.isRunning(), false)
      assert.equal(wrapper.getTerminal(), null)
      assert.equal(wrapper.getPid(), null)
    })

    it("drops its terminal event subscriptions", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      assert.equal(fake.listenerCount, 2)

      fake.closeTerminal(wrapper.getTerminal())

      assert.equal(fake.listenerCount, 0)
    })

    it("ignores other terminals closing", async() => {
      const other = fake.addTerminal("Other")
      const wrapper = new ProcessWrapper({command: "x", terminalName: "Mine"})
      const exits = events(wrapper)

      await wrapper.start()
      fake.closeTerminal(other)

      assert.deepEqual(exits, [])
      assert.equal(wrapper.isRunning(), true)
      assert.equal(fake.listenerCount, 2)
    })

    it("creates a new terminal on the next start", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      const first = wrapper.getTerminal()

      fake.closeTerminal(first)
      await wrapper.start()

      assert.equal(fake.created.length, 2)
      assert.notEqual(wrapper.getTerminal(), first)
      assert.equal(wrapper.isRunning(), true)
    })
  })

  describe("dispose", () => {
    it("does nothing on a wrapper that was never started", () => {
      new ProcessWrapper({command: "x"}).dispose()

      assert.equal(fake.listenerCount, 0)
    })

    it("drops the terminal event subscriptions", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      wrapper.dispose()

      assert.equal(fake.listenerCount, 0)
    })

    it("drops them for a wrapper whose command has finished", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      fake.endExecution(wrapper.getTerminal(), 0)
      wrapper.dispose()

      assert.equal(fake.listenerCount, 0)
    })

    it("is no longer running and forgets its terminal and pid", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      wrapper.dispose()

      assert.equal(wrapper.isRunning(), false)
      assert.equal(wrapper.getTerminal(), null)
      assert.equal(wrapper.getPid(), null)
    })

    it("leaves the terminal open and sends no signal", async t => {
      const kill = mockKill(t)
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      const terminal = wrapper.getTerminal()

      wrapper.dispose()

      assert.deepEqual(fake.terminals, [terminal])
      assert.equal(kill.callCount(), 0)
    })

    it("emits nothing for later events on the old terminal", async() => {
      const wrapper = new ProcessWrapper({command: "x"})
      const exits = events(wrapper)

      await wrapper.start()

      const terminal = wrapper.getTerminal()

      wrapper.dispose()
      fake.endExecution(terminal, 0)
      fake.closeTerminal(terminal)

      assert.deepEqual(exits, [])
    })

    it("can be called twice", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      wrapper.dispose()
      wrapper.dispose()

      assert.equal(fake.listenerCount, 0)
    })

    it("can be started again afterwards", async() => {
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      wrapper.dispose()
      await wrapper.start()

      assert.equal(wrapper.isRunning(), true)
      assert.equal(fake.listenerCount, 2)
    })

    it("stays let go when disposed while the shell is still starting", async() => {
      const shell = Promise.withResolvers()
      const wrapper = new ProcessWrapper({command: "x"})

      fake.addTerminal("Process", shell.promise)

      const starting = wrapper.start()

      wrapper.dispose()
      shell.resolve(4242)
      await starting

      assert.equal(fake.listenerCount, 0)
      assert.equal(wrapper.isRunning(), false)
      assert.equal(wrapper.getTerminal(), null)
      assert.equal(wrapper.getPid(), null)
    })

    it("watches only the latest start when restarted while still starting", async() => {
      const shell = Promise.withResolvers()
      const wrapper = new ProcessWrapper({command: "x"})
      const exits = events(wrapper)
      const terminal = fake.addTerminal("Process", shell.promise)

      const first = wrapper.start()

      wrapper.dispose()

      const second = wrapper.start()

      shell.resolve(4242)
      await Promise.all([first, second])
      fake.endExecution(terminal, 0)

      assert.equal(fake.listenerCount, 2)
      assert.equal(wrapper.getPid(), 4242)
      assert.deepEqual(exits, [[0]])
    })
  })

  describe("stop", () => {
    it("does nothing when never started", async t => {
      const kill = mockKill(t)
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.stop()

      assert.equal(kill.callCount(), 0)
    })

    it("does nothing once the command has finished", async t => {
      const kill = mockKill(t)
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      fake.endExecution(wrapper.getTerminal(), 0)
      await wrapper.stop()

      assert.equal(kill.callCount(), 0)
    })

    it("sends SIGTERM to the terminal's process", async t => {
      const kill = mockKill(t)
      const wrapper = new ProcessWrapper({command: "x"})

      fake.setNextProcessId(999)
      await wrapper.start()
      await wrapper.stop()

      assert.equal(kill.callCount(), 1)
      assert.deepEqual(kill.calls[0].arguments, [999, "SIGTERM"])
    })

    it("is no longer running and forgets its terminal and pid", async t => {
      mockKill(t)

      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      await wrapper.stop()

      assert.equal(wrapper.isRunning(), false)
      assert.equal(wrapper.getTerminal(), null)
      assert.equal(wrapper.getPid(), null)
    })

    it("drops its terminal event subscriptions", async t => {
      mockKill(t)

      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      await wrapper.stop()

      assert.equal(fake.listenerCount, 0)
    })

    it("emits nothing for later events on the old terminal", async t => {
      mockKill(t)

      const wrapper = new ProcessWrapper({command: "x"})
      const exits = events(wrapper)

      await wrapper.start()

      const terminal = wrapper.getTerminal()

      await wrapper.stop()
      fake.endExecution(terminal, 143)
      fake.closeTerminal(terminal)

      assert.deepEqual(exits, [])
    })

    it("kills only once when called twice", async t => {
      const kill = mockKill(t)
      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      await wrapper.stop()
      await wrapper.stop()

      assert.equal(kill.callCount(), 1)
    })

    it("treats an already-gone process (ESRCH) as stopped", async t => {
      mockKill(t, () => {
        throw errno("ESRCH")
      })

      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()
      await wrapper.stop()

      assert.equal(wrapper.isRunning(), false)
      assert.equal(wrapper.getTerminal(), null)
      assert.equal(fake.listenerCount, 0)
    })

    it("rejects with any other kill error and stays running", async t => {
      mockKill(t, () => {
        throw errno("EPERM")
      })

      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      await assert.rejects(wrapper.stop(), {code: "EPERM"})
      assert.equal(wrapper.isRunning(), true)
      assert.notEqual(wrapper.getTerminal(), null)
    })

    it("sends no signal when the terminal has no process id", async t => {
      const kill = mockKill(t)
      const wrapper = new ProcessWrapper({command: "x"})

      fake.setNextProcessId(undefined)
      await wrapper.start()
      await wrapper.stop()

      assert.equal(kill.callCount(), 0)
    })

    it("can be started again afterwards", async t => {
      mockKill(t)

      const wrapper = new ProcessWrapper({command: "x"})

      await wrapper.start()

      const terminal = wrapper.getTerminal()

      await wrapper.stop()
      await wrapper.start()

      assert.equal(wrapper.isRunning(), true)
      assert.equal(wrapper.getTerminal(), terminal)
      assert.deepEqual(terminal.sent, ["x", "x"])
    })
  })
})

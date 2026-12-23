import {describe, it, afterEach} from "node:test"
import assert from "node:assert/strict"
import {ChildProcess} from "node:child_process"
import {realpathSync} from "node:fs"
import {tmpdir} from "node:os"

import ProcessWrapper from "../../src/ProcessWrapper.js"
import {fake} from "../helpers/vscode.js"
import {errno, next, until} from "../helpers/util.js"

const windows = process.platform === "win32"

// Scripts for the child, run with `node -e`.
const IDLE = "console.log('ready'); setInterval(() => {}, 1000)"
const STUBBORN = "process.on('SIGTERM', () => {}); " + IDLE

describe("ProcessWrapper (direct mode)", () => {
  /** @type {Array<ProcessWrapper>} */
  const started = []

  /**
   * Start a node child running the given script.
   *
   * @param {string} script - The script source.
   * @param {object} [options] - Extra ProcessWrapper options.
   * @returns {ProcessWrapper} The wrapper, not yet started.
   */
  const node = (script, options = {}) => {
    const wrapper = new ProcessWrapper({
      command: process.execPath,
      args: ["-e", script],
      useTerminal: false,
      ...options,
    })

    started.push(wrapper)

    return wrapper
  }

  /**
   * Start an idle child and wait until it is up.
   *
   * @param {string} [script] - The script source.
   * @returns {Promise<ProcessWrapper>} The running wrapper.
   */
  const running = async(script = IDLE) => {
    const wrapper = node(script)
    const ready = until(wrapper, "stdout", "ready")

    await wrapper.start()
    await ready

    return wrapper
  }

  afterEach(async() => {
    for(const wrapper of started.splice(0)) {
      const pid = wrapper.getPid()

      if(pid) {
        try {
          process.kill(pid, "SIGKILL")
        } catch{
          // already gone
        }
      }
    }
  })

  describe("start", () => {
    it("spawns the command without opening a terminal", async() => {
      const wrapper = node("")
      const exit = next(wrapper, "exit")

      await wrapper.start()
      await exit

      assert.equal(fake.terminals.length, 0)
      assert.equal(wrapper.getTerminal(), null)
    })

    it("reports the child's pid and is running", async() => {
      const wrapper = await running()

      assert.equal(typeof wrapper.getPid(), "number")
      assert.equal(wrapper.isRunning(), true)
    })

    it("emits stdout as strings", async() => {
      const wrapper = node("process.stdout.write('hello out')")
      const output = until(wrapper, "stdout", "hello out")

      await wrapper.start()

      assert.equal(await output, "hello out")
    })

    it("emits stderr as strings", async() => {
      const wrapper = node("process.stderr.write('hello err')")
      const output = until(wrapper, "stderr", "hello err")

      await wrapper.start()

      assert.equal(await output, "hello err")
    })

    it("passes the arguments to the command", async() => {
      const script = "process.stdout.write(process.argv.slice(1).join(','))"
      const wrapper = node(script, {args: ["-e", script, "a", "b c"]})
      const output = until(wrapper, "stdout", "a,b c")

      await wrapper.start()

      assert.equal(await output, "a,b c")
    })

    it("runs in the given working directory", async() => {
      const cwd = realpathSync(tmpdir())
      const wrapper = node("console.log(process.cwd())", {cwd})

      // Wait for the whole line rather than for the exit: the child's exit
      // can be reported before its last output has been read.
      const output = until(wrapper, "stdout", "\n")

      await wrapper.start()

      assert.equal(realpathSync((await output).trim()), cwd)
    })

    it("adds the given env to the inherited environment", async t => {
      process.env.MUDDLIT_TEST_INHERITED = "inherited"
      t.after(() => delete process.env.MUDDLIT_TEST_INHERITED)

      const script = "process.stdout.write("
        + "process.env.MUDDLIT_TEST_INHERITED + '/' + process.env.MUDDLIT_TEST_GIVEN)"
      const wrapper = node(script, {env: {MUDDLIT_TEST_GIVEN: "given"}})
      const output = until(wrapper, "stdout", "/given")

      await wrapper.start()

      assert.equal(await output, "inherited/given")
    })

    it("lets the given env override the inherited environment", async t => {
      process.env.MUDDLIT_TEST_OVERRIDE = "inherited"
      t.after(() => delete process.env.MUDDLIT_TEST_OVERRIDE)

      const wrapper = node(
        "process.stdout.write(process.env.MUDDLIT_TEST_OVERRIDE)",
        {env: {MUDDLIT_TEST_OVERRIDE: "given"}}
      )
      const output = until(wrapper, "stdout", "given")

      await wrapper.start()

      assert.equal(await output, "given")
    })

    it("rejects while already running", async() => {
      const wrapper = await running()

      await assert.rejects(wrapper.start(), /Process is already running/)
    })

    it("emits error when the command does not exist", async() => {
      const wrapper = new ProcessWrapper({
        command: "muddlit-no-such-command-anywhere",
        useTerminal: false,
      })
      const failure = next(wrapper, "error")

      await wrapper.start()

      const [error] = await failure

      assert.equal(error.code, "ENOENT")
    })
  })

  describe("when the child exits", () => {
    it("emits exit with the exit code and no signal", async() => {
      const wrapper = node("process.exit(7)")
      const exit = next(wrapper, "exit")

      await wrapper.start()

      assert.deepEqual(await exit, [7, null])
    })

    it("is no longer running and forgets its pid", async() => {
      const wrapper = node("")
      const exit = next(wrapper, "exit")

      await wrapper.start()
      await exit

      assert.equal(wrapper.isRunning(), false)
      assert.equal(wrapper.getPid(), null)
    })

    it("can be started again", async() => {
      const wrapper = node("process.exit(2)")

      for(const _ of [1, 2]) {
        const exit = next(wrapper, "exit")

        await wrapper.start()

        assert.deepEqual(await exit, [2, null])
      }
    })
  })

  describe("stop", () => {
    it("does nothing when never started", async() => {
      await node("").stop()
    })

    it("does nothing once the child has exited", async() => {
      const wrapper = node("")
      const exit = next(wrapper, "exit")

      await wrapper.start()
      await exit
      await wrapper.stop()

      assert.equal(wrapper.isRunning(), false)
    })

    it("terminates the child and resolves once it has exited", async() => {
      const wrapper = await running()
      const exit = next(wrapper, "exit")

      await wrapper.stop()
      await exit

      assert.equal(wrapper.isRunning(), false)
      assert.equal(wrapper.getPid(), null)
    })

    it("reports SIGTERM as the reason for the exit", {skip: windows}, async() => {
      const wrapper = await running()
      const exit = next(wrapper, "exit")

      await wrapper.stop()

      assert.deepEqual(await exit, [null, "SIGTERM"])
    })

    it(
      "sends SIGKILL when the child outlives the timeout",
      {skip: windows},
      async() => {
        const wrapper = await running(STUBBORN)
        const exit = next(wrapper, "exit")

        await wrapper.stop(100)

        assert.deepEqual(await exit, [null, "SIGKILL"])
        assert.equal(wrapper.isRunning(), false)
      }
    )

    it("rejects when the child cannot be signalled", async t => {
      const wrapper = await running()

      t.mock.method(ChildProcess.prototype, "kill", () => {
        throw errno("EPERM")
      })

      await assert.rejects(wrapper.stop(), {code: "EPERM"})
      assert.equal(wrapper.isRunning(), true)
    })

    it("rejects when the child reports an error while stopping", async t => {
      const wrapper = await running()
      const failure = errno("EPERM")
      const reported = next(wrapper, "error")

      t.mock.method(ChildProcess.prototype, "kill", function() {
        queueMicrotask(() => this.emit("error", failure))

        return true
      })

      await assert.rejects(wrapper.stop(), failure)
      assert.deepEqual(await reported, [failure])
    })

    it("can be started again afterwards", async() => {
      const wrapper = await running()

      await wrapper.stop()

      const ready = until(wrapper, "stdout", "ready")

      await wrapper.start()
      await ready

      assert.equal(wrapper.isRunning(), true)
    })
  })
})

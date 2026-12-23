import {describe, it} from "node:test"
import assert from "node:assert/strict"
import {EventEmitter} from "node:events"

import {next, until} from "../helpers/util.js"

describe("test helpers", () => {
  describe("until", () => {
    it("resolves with everything received once the text has arrived", async() => {
      const emitter = new EventEmitter()
      const waiting = until(emitter, "stdout", "ready")

      emitter.emit("stdout", "getting ")
      emitter.emit("stdout", "ready\n")

      assert.equal(await waiting, "getting ready\n")
      assert.equal(emitter.listenerCount("stdout"), 0)
    })

    it("rejects at the deadline, saying what it did receive", async() => {
      const emitter = new EventEmitter()
      const waiting = until(emitter, "stdout", "ready", 20)

      emitter.emit("stdout", "something else")

      await assert.rejects(
        waiting,
        /no "ready" on "stdout" within 20 ms; got "something else"/
      )
    })

    it("stops listening once the deadline has passed", async() => {
      const emitter = new EventEmitter()

      await assert.rejects(until(emitter, "stdout", "ready", 20))

      assert.equal(emitter.listenerCount("stdout"), 0)
    })
  })

  describe("next", () => {
    it("resolves with the event's arguments", async() => {
      const emitter = new EventEmitter()
      const waiting = next(emitter, "exit")

      emitter.emit("exit", 0, null)

      assert.deepEqual(await waiting, [0, null])
    })

    it("rejects at the deadline and stops listening", async() => {
      const emitter = new EventEmitter()

      await assert.rejects(
        next(emitter, "exit", 20),
        /no "exit" event within 20 ms/
      )
      assert.equal(emitter.listenerCount("exit"), 0)
    })
  })
})

import {describe, it} from "node:test"
import assert from "node:assert/strict"
import os from "node:os"

import Config from "../../src/Config.js"

describe("Config", () => {
  describe("getOs", () => {
    it("returns the current platform", () => {
      assert.equal(Config.getOs(), process.platform)
    })

    it("asks node:os each time it is called", t => {
      const platform = t.mock.method(os, "platform", () => "plan9")

      assert.equal(Config.getOs(), "plan9")
      assert.equal(platform.mock.callCount(), 1)
    })
  })
})

import {describe, it} from "node:test"
import assert from "node:assert/strict"
import {existsSync, readFileSync} from "node:fs"
import {fileURLToPath} from "node:url"

const root = new URL("../../", import.meta.url)
const read = file => readFileSync(new URL(file, root), "utf8")
const manifest = JSON.parse(read("package.json"))

describe("package.json", () => {
  it("points main at the CommonJS entry file", () => {
    assert.equal(manifest.main, "./src/ritual-sacrifice-to-cjs.cjs")
    assert.ok(existsSync(new URL(manifest.main, root)))
  })

  it("has an icon that exists", () => {
    assert.ok(existsSync(new URL(manifest.icon, root)))
  })

  it("prefixes every command with \"muddlit.\"", () => {
    for(const {command} of manifest.contributes.commands)
      assert.match(command, /^muddlit\.[a-z]+$/)
  })

  it("titles every command \"muddlit: …\"", () => {
    for(const {title} of manifest.contributes.commands)
      assert.match(title, /^muddlit: \S/)
  })

  it("contributes each command once", () => {
    const ids = manifest.contributes.commands.map(c => c.command)

    assert.deepEqual(ids, [...new Set(ids)])
  })

  it("has the CommonJS entry load the file esbuild writes", () => {
    const outfile = /outfile:\s*"([^"]+)"/.exec(read("esbuild.config.js"))[1]
    const loaded = /WhatWeCameHereFor = "\.\/([^"]+)"/.exec(read(manifest.main))[1]

    assert.equal(outfile, `src/${loaded}`)
  })

  it("keeps the tests out of the packaged extension", () => {
    const ignored = read(".vscodeignore").split(/\r?\n/)

    assert.ok(ignored.includes("tests/"), fileURLToPath(new URL(".vscodeignore", root)))
  })
})

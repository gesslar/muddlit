import {describe, it, beforeEach, afterEach} from "node:test"
import assert from "node:assert/strict"
import {spawnSync} from "node:child_process"
import {existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath} from "node:url"

const script = fileURLToPath(
  new URL("../../scripts/assure-clean-vsix-directory.mjs", import.meta.url)
)

describe("scripts/assure-clean-vsix-directory.mjs", () => {
  /** @type {string} */
  let cwd

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "muddlit-vsix-"))
  })

  afterEach(() => rmSync(cwd, {recursive: true, force: true}))

  const run = () => spawnSync(process.execPath, [script], {cwd, encoding: "utf8"})
  const vsix = (...parts) => join(cwd, "vsix", ...parts)

  it("creates the vsix directory when it is missing", () => {
    const result = run()

    assert.equal(result.status, 0)
    assert.ok(statSync(vsix()).isDirectory())
    assert.deepEqual(readdirSync(vsix()), [])
  })

  it("leaves an empty vsix directory alone", () => {
    mkdirSync(vsix())

    const result = run()

    assert.equal(result.status, 0)
    assert.equal(result.stdout, "")
    assert.deepEqual(readdirSync(vsix()), [])
  })

  it("removes every .vsix file", () => {
    mkdirSync(vsix())
    writeFileSync(vsix("muddlit-1.0.3.vsix"), "old")
    writeFileSync(vsix("muddlit-1.0.4.vsix"), "older")

    const result = run()

    assert.equal(result.status, 0)
    assert.deepEqual(readdirSync(vsix()), [])
  })

  it("names each file it removes", () => {
    mkdirSync(vsix())
    writeFileSync(vsix("muddlit-1.0.3.vsix"), "old")
    writeFileSync(vsix("muddlit-1.0.4.vsix"), "older")

    const lines = run().stdout.trim().split(/\r?\n/).sort()

    assert.deepEqual(lines, [
      "Removing muddlit-1.0.3.vsix",
      "Removing muddlit-1.0.4.vsix",
    ])
  })

  it("keeps files that are not .vsix", () => {
    mkdirSync(vsix())
    writeFileSync(vsix("muddlit-1.0.4.vsix"), "old")
    writeFileSync(vsix("notes.txt"), "keep")
    writeFileSync(vsix("muddlit.vsix.bak"), "keep")

    run()

    assert.deepEqual(readdirSync(vsix()).sort(), ["muddlit.vsix.bak", "notes.txt"])
  })

  it("keeps .vsix files in subdirectories", () => {
    mkdirSync(vsix("archive"), {recursive: true})
    writeFileSync(vsix("archive", "muddlit-0.9.0.vsix"), "keep")

    const result = run()

    assert.equal(result.status, 0)
    assert.ok(existsSync(vsix("archive", "muddlit-0.9.0.vsix")))
  })

  it("fails when vsix is a file", () => {
    writeFileSync(vsix(), "not a directory")

    const result = run()

    assert.equal(result.status, 1)
    assert.match(result.stderr, /'vsix' is not a directory\./)
    assert.ok(statSync(vsix()).isFile())
  })

  it("fails when an entry named like a .vsix file cannot be removed", () => {
    mkdirSync(vsix("stubborn.vsix"), {recursive: true})

    const result = run()

    assert.equal(result.status, 1)
    assert.ok(existsSync(vsix("stubborn.vsix")))
  })
})

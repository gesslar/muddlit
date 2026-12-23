import {once} from "node:events"

let serial = 0

/**
 * Import a source module as a fresh instance, so that static state (such as
 * Builder's current process) starts clean.
 *
 * @param {string} file - File name within src/, e.g. "Builder.js".
 * @returns {Promise<any>} The module namespace.
 */
export const freshImport = async file =>
  await import(new URL(`../../src/${file}?fresh=${++serial}`, import.meta.url).href)

/**
 * Replace process.kill for the duration of a test, so that stopping a fake
 * terminal never signals a real process.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @param {Function} [implementation] - What process.kill should do instead.
 * @returns {import("node:test").Mock<Function>} The mock, for inspecting calls.
 */
export const mockKill = (t, implementation = () => true) =>
  t.mock.method(process, "kill", implementation).mock

/**
 * Silence and capture the console methods that toolkit's Term writes to.
 *
 * @param {import("node:test").TestContext} t - The test context.
 * @returns {{info: import("node:test").Mock<Function>, error: import("node:test").Mock<Function>}} The mocks.
 */
export const mockConsole = t => ({
  info: t.mock.method(console, "info", () => {}).mock,
  error: t.mock.method(console, "error", () => {}).mock,
})

/**
 * Build an error carrying a Node-style code.
 *
 * @param {string} code - The error code, e.g. "ESRCH".
 * @returns {Error & {code: string}} The error.
 */
export const errno = code => Object.assign(new Error(`kill ${code}`), {code})

/** How long the waits below hold on before giving up, in milliseconds. */
const DEADLINE = 10_000

/**
 * Wait for an event and return its arguments. Rejects if the event has not
 * arrived by the deadline, so a child that never reports cannot stall the run.
 *
 * @param {import("node:events").EventEmitter} emitter - The emitter.
 * @param {string} event - The event name.
 * @param {number} [deadline] - Milliseconds to wait.
 * @returns {Promise<Array<any>>} The event arguments.
 */
export const next = async(emitter, event, deadline = DEADLINE) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), deadline)

  try {
    return await once(emitter, event, {signal: controller.signal})
  } catch(error) {
    if(error.name === "AbortError")
      throw new Error(`no "${event}" event within ${deadline} ms`)

    throw error
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Collect emitted chunks until they contain the given text. Rejects if the
 * text has not arrived by the deadline, so a child that stays alive without
 * printing it cannot stall the run.
 *
 * @param {import("node:events").EventEmitter} emitter - The emitter.
 * @param {string} event - The event name, e.g. "stdout".
 * @param {string} text - The text to wait for.
 * @param {number} [deadline] - Milliseconds to wait.
 * @returns {Promise<string>} Everything received up to and including the text.
 */
export const until = (emitter, event, text, deadline = DEADLINE) =>
  new Promise((resolve, reject) => {
    let seen = ""

    const listener = chunk => {
      seen += chunk

      if(seen.includes(text)) {
        clearTimeout(timer)
        emitter.off(event, listener)
        resolve(seen)
      }
    }

    const timer = setTimeout(() => {
      emitter.off(event, listener)
      reject(new Error(
        `no ${JSON.stringify(text)} on "${event}" within ${deadline} ms; `
        + `got ${JSON.stringify(seen)}`
      ))
    }, deadline)

    emitter.on(event, listener)
  })

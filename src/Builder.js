import * as vscode from "vscode"
import ProcessWrapper from "./ProcessWrapper.js"
import {Term, Valid} from "@gesslar/toolkit"

/**
 * @import {ExtensionContext} from "vscode"
 */

// Messaging aliases
const {showInformationMessage,showErrorMessage} = vscode.window

export default class Builder {
  static #terminalName = "muddy Build"

  /** @type {ProcessWrapper?} */
  static #processWrapper = null

  static #info = (/** @type {string} */ msg) =>
    [showInformationMessage,Term.info].forEach(f => f(msg))

  static #error = (/** @type {string} */ msg) =>
    [showErrorMessage,Term.error].forEach(f => f(msg))

  /**
   * Let go of a wrapper. Another command may have replaced or released the
   * current one while this one was being awaited, so the wrapper is passed
   * in, and the current one is forgotten only if it is still the same.
   *
   * @param {ProcessWrapper} wrapper - The wrapper to dispose.
   */
  static #release = wrapper => {
    wrapper.dispose()

    if(this.#processWrapper === wrapper)
      this.#processWrapper = null
  }

  /**
   * Get the build command
   *
   * @param {string?} type - The type of build to run
   * @returns {Array<string>?} - The build command
   */
  static #getBuildCommand = type => {
    const buildCommand = ["npx", "-y", "@gesslar/muddy"]

    if(type === "watch")
      buildCommand.push("-w")
    else if(type === "generate")
      buildCommand.push("--generate")

    return buildCommand
  }

  /**
   * Build the project
   *
   * @param {ExtensionContext} _context - The VS Code extension context.
   * @param {string?} [type] - The type of build to run. Accepts "watch", "generate", or null.
   * @returns {Promise<void>}
   */
  static build = async(_context, type=null) => {
    Valid.assert(type === "watch" || type === "generate" || type === null, "Invalid build type")

    if(this.#processWrapper?.isRunning()) {
      this.#error("Terminal is already busy.")

      return
    }

    if(type === "watch")
      this.#info("Building with muddy in watch mode...")
    else if(type === "generate")
      this.#info("Generating muddy project...")
    else
      this.#info("Building with muddy...")

    const buildCommand = this.#getBuildCommand(type)

    if(!buildCommand) {
      this.#error("muddy not found. Please install @gesslar/muddy.")

      return
    }

    const [command, ...args] = buildCommand

    // The previous build's wrapper is finished; release its listeners.
    this.#processWrapper?.dispose()

    const wrapper = new ProcessWrapper({
      command,
      args,
      terminalName: this.#terminalName,
      useTerminal: true
    })

    this.#processWrapper = wrapper

    try {
      await wrapper.start()
    } catch(error) {
      this.#error(`Failed to start muddy: ${error.message}`)
      this.#release(wrapper)
    }
  }

  /**
   * Stop the running build process
   *
   * @param {ExtensionContext} _context - The VS Code extension context.
   * @returns {Promise<void>}
   */
  static stop = async _context => {
    const wrapper = this.#processWrapper

    if(!wrapper?.isRunning())
      return

    try {
      await wrapper.stop()
      this.#info("Build process stopped.")
    } catch(error) {
      this.#error(`Failed to stop process: ${error.message}`)
    } finally {
      this.#release(wrapper)
    }
  }

  /**
   * Build the project in watch mode
   *
   * @param {ExtensionContext} context - The VS Code extension context.
   * @returns {Promise<void>}
   */
  static watch = async context => await Builder.build(context, "watch")

  /**
   * Generate the project
   *
   * @param {ExtensionContext} context - The VS Code extension context.
   * @returns {Promise<void>}
   */
  static generate = async context => await Builder.build(context, "generate")

}

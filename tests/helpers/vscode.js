/**
 * A fake of the parts of the `vscode` API that muddlit uses.
 *
 * `tests/helpers/register.js` resolves the bare specifier "vscode" to this
 * file, so the extension source and the tests share one instance. Tests drive
 * and inspect it through the `fake` export.
 */

const state = {
  /** @type {Array<FakeTerminal>} */
  terminals: [],
  /** @type {Array<object>} */
  created: [],
  /** @type {Array<string>} */
  info: [],
  /** @type {Array<string>} */
  errors: [],
  /** @type {Map<string, Function>} */
  commands: new Map(),
  /** @type {Set<Function>} */
  endListeners: new Set(),
  /** @type {Set<Function>} */
  closeListeners: new Set(),
  /** @type {Error?} */
  createError: null,
  /** @type {number|undefined} */
  nextProcessId: 4242,
}

class FakeTerminal {
  /** @type {Array<string>} */
  sent = []

  /** @type {Array<boolean|undefined>} */
  shown = []

  constructor(name, options, processId) {
    this.name = name
    this.creationOptions = options
    this.processId = Promise.resolve(processId)
  }

  show(preserveFocus) {
    this.shown.push(preserveFocus)
  }

  sendText(text) {
    this.sent.push(text)
  }
}

const subscribe = (/** @type {Set<Function>} */ listeners) => listener => {
  listeners.add(listener)

  return {dispose: () => listeners.delete(listener)}
}

export const window = {
  get terminals() {
    return state.terminals
  },

  createTerminal(options) {
    if(state.createError)
      throw state.createError

    const terminal = new FakeTerminal(options.name, options, state.nextProcessId)

    state.created.push(options)
    state.terminals.push(terminal)

    return terminal
  },

  showInformationMessage(message) {
    state.info.push(message)

    return Promise.resolve(undefined)
  },

  showErrorMessage(message) {
    state.errors.push(message)

    return Promise.resolve(undefined)
  },

  onDidEndTerminalShellExecution: subscribe(state.endListeners),
  onDidCloseTerminal: subscribe(state.closeListeners),
}

export const commands = {
  registerCommand(id, handler) {
    if(state.commands.has(id))
      throw new Error(`command '${id}' already exists`)

    state.commands.set(id, handler)

    return {dispose: () => state.commands.delete(id)}
  },

  async executeCommand(id, ...args) {
    const handler = state.commands.get(id)

    if(!handler)
      throw new Error(`command '${id}' not found`)

    return await handler(...args)
  },
}

/**
 * Test-side controls and inspection for the fake.
 */
export const fake = {
  /** Information messages shown so far. */
  get info() {
    return state.info
  },

  /** Error messages shown so far. */
  get errors() {
    return state.errors
  },

  /** Open terminals. */
  get terminals() {
    return state.terminals
  },

  /** Options passed to each `createTerminal` call. */
  get created() {
    return state.created
  },

  /** Ids of the registered commands. */
  get commandIds() {
    return [...state.commands.keys()]
  },

  /** Number of live terminal event subscriptions. */
  get listenerCount() {
    return state.endListeners.size + state.closeListeners.size
  },

  /**
   * Open a terminal as if the user (or an earlier build) had created it.
   *
   * @param {string} name - The terminal name.
   * @param {number|Promise<number|undefined>} [processId] - The shell process
   *   id. Pass a pending promise for a terminal whose shell is still starting.
   * @returns {FakeTerminal} The terminal.
   */
  addTerminal(name, processId = state.nextProcessId) {
    const terminal = new FakeTerminal(name, {name}, processId)

    state.terminals.push(terminal)

    return terminal
  },

  /**
   * Set the process id given to terminals created from now on.
   *
   * @param {number|undefined} processId - The shell process id.
   */
  setNextProcessId(processId) {
    state.nextProcessId = processId
  },

  /**
   * Make `createTerminal` throw.
   *
   * @param {Error?} error - The error to throw, or null to stop throwing.
   */
  failCreateTerminal(error) {
    state.createError = error
  },

  /**
   * Fire onDidEndTerminalShellExecution.
   *
   * @param {FakeTerminal} terminal - The terminal whose command finished.
   * @param {...(number|undefined)} rest - The command's exit code; 0 when omitted.
   */
  endExecution(terminal, ...rest) {
    const exitCode = rest.length ? rest[0] : 0
    for(const listener of [...state.endListeners])
      listener({terminal, exitCode})
  },

  /**
   * Close a terminal and fire onDidCloseTerminal.
   *
   * @param {FakeTerminal} terminal - The terminal to close.
   */
  closeTerminal(terminal) {
    const index = state.terminals.indexOf(terminal)

    if(index !== -1)
      state.terminals.splice(index, 1)

    for(const listener of [...state.closeListeners])
      listener(terminal)
  },

  /**
   * Return the fake to its initial state. Open terminals are closed first so
   * that anything still watching them sees them go.
   */
  reset() {
    for(const terminal of [...state.terminals])
      fake.closeTerminal(terminal)

    state.terminals.length = 0
    state.created.length = 0
    state.info.length = 0
    state.errors.length = 0
    state.commands.clear()
    state.endListeners.clear()
    state.closeListeners.clear()
    state.createError = null
    state.nextProcessId = 4242
  },
}

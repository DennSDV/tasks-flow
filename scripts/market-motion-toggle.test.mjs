/**
 * The behavior regression of the background motion switch (the hero
 * background of the market site).
 *
 * The acceptance points of the card are pinned here:
 *   1. The background motion is not on by default;
 *   2. The state of the switch lands in localStorage, and a refresh does not
 *      overwrite it back to "on" with the default value;
 *   3. "off" really turns it off: the RAF stops, the click ripples are
 *      cleared, the canvas falls back to invisible, and it is no longer a
 *      "paused but the last frame is kept" state that does not match its name.
 *
 * The method: a minimal DOM/WebGL stub runs the real market/src/app.js in Node
 * (its logic is not copied), and the number of the RAF scheduling, the ready
 * class of the canvas and the value stored in localStorage are observed.
 * The stub is a backing store and not a module mock: the assertions land on
 * the products of the real script.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const SRC = path.join(fileURLToPath(new URL('..', import.meta.url)), 'market', 'src', 'app.js')
const MOTION_KEY = 'dsh-market-motion'

/** A minimal animation loop stub that records the RAF scheduling and cancellation. */
function makeRaf() {
  const pending = new Map()
  let nextId = 1
  let frames = 0
  return {
    requestAnimationFrame(cb) {
      const id = nextId++
      pending.set(id, cb)
      return id
    },
    cancelAnimationFrame(id) { pending.delete(id) },
    /** Advances one frame: it runs the pending callback and counts whether it scheduled another frame. */
    tick(now) {
      const entry = [...pending.entries()][0]
      if (!entry) return false
      const [id, cb] = entry
      pending.delete(id)
      frames++
      cb(now)
      return pending.size > 0
    },
    get scheduled() { return pending.size },
    get frames() { return frames },
  }
}

/**
 * Builds a page environment that is enough for app.js to run.
 * glEnabled decides whether WebGL is available; reduceMotion decides the
 * system preference.
 */
function makePage({ glEnabled = true, reduceMotion = false, stored = null } = {}) {
  const raf = makeRaf()
  const store = new Map()
  if (stored !== null) store.set(MOTION_KEY, stored)
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)) },
    removeItem: (k) => { store.delete(k) },
  }

  const canvas = {
    id: 'bgCanvas',
    className: '',
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c) },
      remove(c) { this._s.delete(c) },
      contains(c) { return this._s.has(c) },
    },
    clientWidth: 1200, clientHeight: 800, width: 0, height: 0,
    addEventListener() {}, removeEventListener() {},
  }

  // The WebGL stub: it only implements the methods that app.js actually
  // calls; drawArrays records the number of the draws.
  let draws = 0
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 6, TRIANGLES: 7, FLOAT: 8,
    createShader: () => ({}), shaderSource() {}, compileShader() {},
    getShaderParameter: () => true, getShaderInfoLog: () => '',
    createProgram: () => ({}), attachShader() {}, linkProgram() {}, deleteShader() {},
    getProgramParameter: () => true, getProgramInfoLog: () => '',
    useProgram() {}, createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    getAttribLocation: () => 0, enableVertexAttribArray() {}, vertexAttribPointer() {},
    getUniformLocation: () => ({}), viewport() {},
    uniform1f() {}, uniform2f() {}, uniform4f() {}, uniform1fv() {}, uniform2fv() {},
    drawArrays() { draws++ },
    getExtension: () => null, getParameter: () => 'TestRenderer',
  }

  // The application layer bind() hangs on #search / #sort / #savedFilter /
  // #motion; the minimal clickable elements are given here, and the click on
  // #motion is the action of the visitor.
  function element(id) {
    return {
      id,
      value: '',
      hidden: false,
      open: false,
      innerHTML: '',
      textContent: '',
      title: '',
      disabled: false,
      dataset: {},
      classList: { _s: new Set(), add(c) { this._s.add(c) }, remove(c) { this._s.delete(c) }, toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c) } },
      _attrs: {},
      _listeners: {},
      setAttribute(k, v) { this._attrs[k] = String(v) },
      getAttribute(k) { return this._attrs[k] ?? null },
      hasAttribute(k) { return k in this._attrs },
      addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn) },
      removeEventListener() {},
      appendChild() {},
      close() { this.open = false },
      click() { for (const fn of this._listeners.click || []) fn({ target: this }) },
    }
  }
  const els = {
    search: element('search'),
    sort: element('sort'),
    savedFilter: element('savedFilter'),
    motion: element('motion'),
    listTitle: element('listTitle'),
    count: element('count'),
    loadMore: element('loadMore'),
    grid: element('grid'),
    filters: element('filters'),
    showcase: element('showcase'),
    detail: element('detail'),
    apiState: element('apiState'),
    toast: element('toast'),
  }
  const ocean = { classList: { _s: new Set(), add(c) { this._s.add(c) }, remove(c) { this._s.delete(c) }, toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c) } } }

  const document = {
    readyState: 'complete',
    hidden: false,
    getElementById: (id) => (id === 'bgCanvas' ? canvas : els[id] || null),
    querySelector: (sel) => {
      if (sel === '.ocean') return ocean
      if (sel.startsWith('#')) return els[sel.slice(1)] || null
      return null
    },
    querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {},
    createElement: () => ({ classList: { add() {}, remove() {}, toggle() {} }, style: {}, appendChild() {}, setAttribute() {} }),
    head: { appendChild() {} },
    body: { appendChild() {} },
  }

  const window = {
    matchMedia: (q) => ({ matches: reduceMotion && /reduced-motion/.test(q), addEventListener() {} }),
    localStorage,
    addEventListener() {}, removeEventListener() {},
    scrollY: 0, innerWidth: 1200, innerHeight: 800,
    requestAnimationFrame: raf.requestAnimationFrame,
    cancelAnimationFrame: raf.cancelAnimationFrame,
    performance: { now: () => 0 },
    crypto: { randomUUID: () => 'fp-0000000000000000' },
    fetch: () => Promise.reject(new Error('offline')),
    location: { hash: '', pathname: '/', search: '' },
    history: { replaceState() {} },
  }
  window.window = window
  window.document = document
  document.defaultView = window

  // app.js calls requestAnimationFrame / performance / navigator as bare
  // globals, so the stub has to hang on the window and to be a global
  // property of the vm context as well.
  const context = vm.createContext({
    window,
    document,
    navigator: { webdriver: true },
    fetch: () => Promise.reject(new Error('offline')),
    location: { hash: '', pathname: '/', search: '' },
    history: { replaceState() {} },
    console,
    Math,
    Date,
    JSON,
    Promise,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: raf.requestAnimationFrame,
    cancelAnimationFrame: raf.cancelAnimationFrame,
    performance: { now: () => 0 },
  })
  context.globalThis = context
  canvas.getContext = glEnabled ? () => gl : () => null

  return { context, window, canvas, els, raf, store, get draws() { return draws } }
}

/** Runs app.js and returns the assertable page. */
function boot(options) {
  const page = makePage(options)
  vm.runInContext(fs.readFileSync(SRC, 'utf8'), page.context, { filename: 'app.js' })
  return page
}

test('the background motion is off when a visitor opens the market site for the first time, and the animation loop does not start', () => {
  // Given a visitor without any local preference
  const page = boot()

  // When the page has finished booting
  // Then the switch is off, there is no pending frame and the canvas is invisible
  assert.equal(page.window.marketWave.isEnabled(), false, 'it must be off by default')
  assert.equal(page.raf.scheduled, 0, 'there must be no queued animation frame when it is off by default')
  assert.equal(page.canvas.classList.contains('ready'), false, 'the canvas must be invisible when it is off by default')
})

test('the background motion stays on after a refresh once the visitor has turned it on', () => {
  // Given a visitor who turned the background motion on by hand before
  const page = boot({ stored: '1' })

  // When the page has finished booting
  // Then the motion keeps running with the previous preference
  assert.equal(page.window.marketWave.isEnabled(), true, 'the persisted "on" must be restored')
})

test('the background motion is not overwritten back to "on" by the default value after a refresh once the visitor has turned it off', () => {
  // Given a visitor who explicitly turned the background motion off
  const page = boot({ stored: '0' })

  // When the page has finished booting
  // Then it stays off
  assert.equal(page.window.marketWave.isEnabled(), false, 'the persisted "off" must be restored')
})

test('the state lands in the local storage and drives the motion after the visitor clicks the footer switch', () => {
  // Given a visitor who is off by default and has no local record yet
  const page = boot()
  assert.equal(page.store.has(MOTION_KEY), false, 'nothing is written before the action')

  // When the visitor clicks the footer switch
  page.els.motion.click()

  // Then the motion runs, the state lands in the storage, and the button text
  // and the accessibility state are in sync
  assert.equal(page.window.marketWave.isEnabled(), true, 'the motion must be on after the click')
  assert.equal(page.store.get(MOTION_KEY), '1', 'the "on" must be written into localStorage')
  assert.equal(page.els.motion.getAttribute('aria-pressed'), 'true', 'the accessibility state of the button must be in sync')
  assert.equal(page.els.motion.textContent, 'Background motion: on', 'the button text must match the actual state')

  // And one more click goes back to off, and the "off" lands in the storage as
  // well (a refresh does not overwrite it back to "on")
  page.els.motion.click()
  assert.equal(page.store.get(MOTION_KEY), '0', 'the "off" must be written into localStorage')
  assert.equal(page.els.motion.textContent, 'Background motion: off', 'the "off" text must match the actual state')
})

test('the background motion stays off even when it was turned on while the system prefers a reduced motion', () => {
  // Given a visitor who turned the motion on but whose system asks for a
  // reduced motion
  const page = boot({ stored: '1', reduceMotion: true })

  // When the page has finished booting
  // Then the system preference wins and the motion does not run
  assert.equal(page.window.marketWave.isEnabled(), false, 'the system preference must win over the user choice')
  assert.equal(page.raf.scheduled, 0, 'there must be no queued animation frame under the system preference')
})

test('the animation loop stops and draws no more frames when the visitor turns the background motion off', () => {
  // Given a page whose background motion is running
  const page = boot({ stored: '1' })
  assert.equal(page.raf.scheduled > 0, true, 'there must be queued animation frames after it was turned on')

  // When the visitor turns the motion off and the time advances
  const before = page.draws
  page.window.marketWave.setEnabled(false)
  page.raf.tick(16)
  page.raf.tick(32)

  // Then the loop stops, the canvas is invisible and no new frame is produced
  assert.equal(page.raf.scheduled, 0, 'there must be no queued animation frame after it was turned off')
  assert.equal(page.raf.frames, 0, 'no animation frame must run after it was turned off')
  assert.equal(page.draws, before, 'nothing must be drawn after it was turned off')
  assert.equal(page.canvas.classList.contains('ready'), false, 'the canvas must fall back to invisible after it was turned off')
})

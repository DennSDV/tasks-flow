/**
 * The stretch LAN forwarder -> inbound gate -> webServer.
 *
 * When the upstream of the forwarder is the gate, only one path remains visible on the public side: a request that is not /ios/v1 is
 * answered with a 404 at the gate hop and the webServer receives not a single connection; only the /ios/v1 upgrade passes through,
 * and its Host is rewritten to the loopback authority the gate dialled itself. Real sockets, no stubs.
 */
import { createServer, type IncomingMessage } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { INGRESS_NOT_FOUND_BODY, createIngressGate } from '../src/host/ingress-gate.ts'
import { LanForwarder } from '../src/host/lan-forward.ts'

/** What every case opened, torn down in the reverse order of opening. */
const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** A fake webServer: counts the connections and catches the /ios/v1 upgrade. */
interface FakeWebServer {
  port: number
  connections: () => number
  upgrades: IncomingMessage[]
}

/**
 * Start a fake webServer.
 * @returns the port, the connection count and the upgrade requests received.
 */
async function fakeWebServer(): Promise<FakeWebServer> {
  let connections = 0
  const upgrades: IncomingMessage[] = []
  const held = new Set<Duplex>()
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' })
    response.end('web-server')
  })
  server.on('connection', () => { connections += 1 })
  server.on('upgrade', (request, socket) => {
    upgrades.push(request)
    held.add(socket)
    socket.on('close', () => { held.delete(socket) })
    // Answer 101 and close the line: this stretch tests the pass-through and the Host rewrite, and neither end has to keep the connection.
    socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  cleanups.push(() => new Promise<void>((resolve) => {
    for (const socket of held) socket.destroy()
    held.clear()
    server.closeAllConnections?.()
    server.close(() => { resolve() })
  }))
  return { port: (server.address() as AddressInfo).port, connections: () => connections, upgrades }
}

/**
 * Start a gate and a forwarder pointing at it.
 * @returns the listening port of the fake webServer and of the forwarder.
 */
async function gateBehindForwarder(): Promise<{ upstream: FakeWebServer; forwardPort: number }> {
  const upstream = await fakeWebServer()
  const gate = createIngressGate({ upstreamHost: '127.0.0.1', upstreamPort: upstream.port })
  const started = await gate.start()
  cleanups.push(() => { gate.stop() })
  const forwarder = new LanForwarder()
  cleanups.push(() => forwarder.stop())
  const state = await forwarder.start('127.0.0.1', 0, started.port)
  expect(state.listening).toBe(true)
  return { upstream, forwardPort: state.port as number }
}

/**
 * Send an ordinary HTTP/1.1 request and read the whole answer.
 * @param port - the listening port of the forwarder.
 * @param path - the request path.
 * @returns the raw text the server answered.
 */
function plainRequest(port: number, path: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      socket.write('GET ' + path + ' HTTP/1.1\r\nHost: 192.168.1.5:' + String(port) + '\r\nConnection: close\r\n\r\n')
    })
    let text = ''
    socket.on('data', (chunk) => { text += chunk.toString('latin1') })
    socket.on('error', reject)
    socket.on('close', () => { resolve(text) })
  })
}

/**
 * Send a WebSocket upgrade and read only the status line.
 * @param port - the listening port of the forwarder.
 * @param path - the request path.
 * @returns the status line, for example 'HTTP/1.1 101 Switching Protocols'.
 */
function upgradeRequest(port: number, path: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      socket.write('GET ' + path + ' HTTP/1.1\r\nHost: 192.168.1.5:' + String(port)
        + '\r\nUpgrade: websocket\r\nConnection: Upgrade'
        + '\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=='
        + '\r\nSec-WebSocket-Version: 13\r\n\r\n')
    })
    let text = ''
    socket.on('data', (chunk) => {
      text += chunk.toString('latin1')
      if (text.includes('\r\n')) {
        socket.destroy()
        resolve(text.slice(0, text.indexOf('\r\n')))
      }
    })
    socket.on('error', reject)
  })
}

describe('the forwarder pins the public face to the gate', () => {
  it('operator: a request that is not /ios/v1 gets a 404 at the gate and the webServer gets no connection at all', async () => {
    // Given a forwarder whose upstream is the gate
    const { upstream, forwardPort } = await gateBehindForwarder()
    // When a LAN client asks for a path the bridge does not serve
    const answer = await plainRequest(forwardPort, '/api/pair/status?x=1')
    // Then the gate refused it itself
    expect(answer.startsWith('HTTP/1.1 404')).toBe(true)
    expect(answer).toContain(INGRESS_NOT_FOUND_BODY)
    // And the host's own routes never saw a connection
    expect(upstream.connections()).toBe(0)
  })

  it('operator: the /ios/v1 upgrade passes through and the Host is rewritten to the loopback authority the gate dialled', async () => {
    // Given the same chain
    const { upstream, forwardPort } = await gateBehindForwarder()
    // When the phone's upgrade arrives at the forwarder
    const status = await upgradeRequest(forwardPort, '/ios/v1')
    // Then the host's upgrade surface answered it
    expect(status).toBe('HTTP/1.1 101 Switching Protocols')
    expect(upstream.connections()).toBe(1)
    expect(upstream.upgrades).toHaveLength(1)
    expect(upstream.upgrades[0]?.url).toBe('/ios/v1')
    // And the Host is the loopback authority the gate dialed, never the LAN one
    expect(upstream.upgrades[0]?.headers.host).toBe('127.0.0.1:' + String(upstream.port))
  })
})

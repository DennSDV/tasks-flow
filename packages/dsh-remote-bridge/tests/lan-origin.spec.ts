/**
 * The LAN fallback of the pairing QR code: the address comes only from the listening fact the LAN forwarder reports itself.
 *
 * Under the default configuration (lanBind off, the host bound to the loopback) nothing listens on the LAN address of this machine, so taking the first
 * of the address list to build the QR code is an address that cannot be dialled. The two below pin "an address only when something listens": the first
 * wants a real listener (port 0 is assigned by the kernel), the second asks the pairing token route for a real answer.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { PairingService } from '../src/core/pairing.ts'
import { WS_PATH } from '../src/core/protocol.ts'
import { lanOriginOf } from '../src/index.ts'
import { LanForwarder } from '../src/host/lan-forward.ts'
import { makePairTokenRoute } from '../src/host/routes.ts'

/** A response that records what the route wrote out. */
class RecordingResponse {
  status = 0
  body = ''

  writeHead(status: number): this {
    this.status = status
    return this
  }

  end(text?: string): void {
    this.body = text ?? ''
  }

  asServerResponse(): ServerResponse {
    return this as unknown as ServerResponse
  }
}

/** A loopback request: the token route only accepts this one source. */
function loopbackRequest(): IncomingMessage {
  return {
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3000' },
    method: 'GET',
  } as unknown as IncomingMessage
}

/**
 * Ask the real pairing token route for one answer: the LAN seam is attached to this forwarder and every other source is removed,
 * so the address written into the answer can only come from the forwarder's own listening fact.
 * @param forwarder - the forwarder that provides the live state.
 * @returns the parsed answer body.
 */
function tokenBodyOf(forwarder: LanForwarder): Record<string, unknown> {
  const saved = process.env.DSH_REMOTE_PUBLIC_BASE_URL
  delete process.env.DSH_REMOTE_PUBLIC_BASE_URL
  try {
    const response = new RecordingResponse()
    const route = makePairTokenRoute({
      pairing: new PairingService(),
      log: () => undefined,
      realtime: () => undefined,
      lan: () => lanOriginOf(forwarder.snapshot()),
    })
    void route.handler(loopbackRequest(), response.asServerResponse())
    expect(response.status).toBe(200)
    return JSON.parse(response.body) as Record<string, unknown>
  } finally {
    if (saved !== undefined) process.env.DSH_REMOTE_PUBLIC_BASE_URL = saved
  }
}

describe('the LAN fallback address comes only from a real listener', () => {
  it('operator: without a listener there is no fallback address, and the pairing token answer carries no origin and no pairingUrl', () => {
    // Given a forwarder that was never started (the default configuration)
    const forwarder = new LanForwarder()
    // Then the LAN fallback has no answer at all
    expect(lanOriginOf(forwarder.snapshot())).toBeUndefined()
    // When the pairing token route answers
    const body = tokenBodyOf(forwarder)
    // Then the phone-facing origin and code are absent rather than unreachable
    expect(body.origin).toBeUndefined()
    expect(body.originSource).toBeUndefined()
    expect(body.pairingUrl).toBeUndefined()
    // And the machine-local link survives, so pairing still works on the host itself
    expect(typeof body.token).toBe('string')
    expect(String(body.url)).toContain(WS_PATH)
  })

  it('operator: while the forwarder is listening it gives the address and port it actually bound, and once it stops there is no fallback address again', async () => {
    // Given a forwarder asked to listen on a kernel-assigned port
    const forwarder = new LanForwarder()
    const state = await forwarder.start('127.0.0.1', 0)
    try {
      // Then the LAN fallback is the address and port the listener actually bound
      expect(state.listening).toBe(true)
      expect(state.port).toBeGreaterThan(0)
      expect(lanOriginOf(forwarder.snapshot())).toEqual({ address: '127.0.0.1', port: state.port })
      // And the pairing code names that listener, not a guess from the address list
      const body = tokenBodyOf(forwarder)
      const address = '127.0.0.1:' + String(state.port)
      expect(body.origin).toBe('http://' + address)
      expect(body.originSource).toBe('lan')
      // The code a phone opens is a socket, so it carries the ws scheme rather
      // than the plain-HTTP one the origin is reported with
      expect(body.pairingUrl).toBe('ws://' + address + WS_PATH + '?token=' + String(body.token))
    } finally {
      await forwarder.stop()
    }
    // When the listener goes away the fallback goes with it: the fact is live, not sticky
    expect(lanOriginOf(forwarder.snapshot())).toBeUndefined()
  })
})

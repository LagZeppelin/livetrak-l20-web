import { afterEach, expect, test, vi } from 'vitest'
import { HubTransport } from './HubTransport'
import type { MixerEvent } from './types'

class FakeSocket {
  static OPEN = 1
  static all: FakeSocket[] = []
  readyState = 0
  sent: string[] = []
  onopen?: () => void
  onclose?: () => void
  onmessage: ((e: { data: string }) => void) | null = null
  constructor() {
    FakeSocket.all.push(this)
  }
  send(m: string) {
    this.sent.push(m)
  }
  close() {
    this.readyState = 3
    this.onclose?.()
  }
  open() {
    this.readyState = 1
    this.onopen?.()
  }
}

afterEach(() => vi.unstubAllGlobals())

test('reconnecting (e.g. after standby) keeps only one socket, and the old one stays silent', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('location', { protocol: 'http:', host: 'pi' })
  const t = new HubTransport({ id: 'ipad', phone: false })
  const events: MixerEvent[] = []
  t.onEvent((e) => events.push(e))
  const first = t.connect()
  FakeSocket.all[0].open()
  await first
  const second = t.connect()
  FakeSocket.all[1].open()
  await second
  const [old, now] = FakeSocket.all
  expect(old.readyState).toBe(3)
  // a stray message on the old socket must not reach the desk
  old.onmessage?.({ data: '{"type":"channel","ch":1,"patch":{"fader":-6}}' })
  expect(events).toEqual([])
  t.send({ type: 'channel', ch: 1, patch: { fader: 0 } })
  expect(now.sent.at(-1)).toContain('"fader":0')
  // the old socket's close must not start yet another connection
  await new Promise((r) => setTimeout(r, 600))
  expect(FakeSocket.all).toHaveLength(2)
})

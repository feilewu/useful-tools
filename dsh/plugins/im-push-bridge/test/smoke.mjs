import assert from 'node:assert/strict'
import { apply } from '../index.js'

const SECRET = 'test-secret-0123456789'
const routes = new Map()
const sent = []

const im = {
  status: () => ({
    sessions: [{
      sessionId: 'session-1',
      key: 'im:test',
      owner: 'owner-1',
      bindings: [{ chat: 'p2p:test@im.wechat', writable: true, home: true }],
    }],
    bots: [{ id: 'wx_test', platform: 'weixin', sid: '1', status: 1 }],
    sources: [{ id: 'wx-source', bot: 'wx_test', chats: ['p2p:test@im.wechat'], users: [], writable: true }],
  }),
  send: async (chat, text) => {
    sent.push({ chat, text })
    return { status: 'confirmed', message: { key: 'msg-1' } }
  },
}

const ctx = {
  get: name => (name === 'im' ? im : undefined),
  effect: fn => {
    const dispose = fn()
    return () => dispose()
  },
  webServer: {
    register: route => {
      assert.equal(routes.has(route.path), false, `duplicate route ${route.path}`)
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  },
}

apply(ctx, { secret: SECRET })
assert.ok(routes.has('/api/dsh-im-push/send'))
assert.ok(routes.has('/api/dsh-im-push/chats'))

const sendRoute = routes.get('/api/dsh-im-push/send')
assert.equal(sendRoute.auth({ headers: { 'x-push-secret': SECRET } }), 'anonymous')
assert.equal(sendRoute.auth({ headers: { 'x-push-secret': 'wrong' } }), 'deny')
assert.equal(sendRoute.auth({ headers: { authorization: `Bearer ${SECRET}` } }), 'anonymous')
assert.equal(sendRoute.auth({ headers: {} }), 'deny')

function request(method, body, headers = {}) {
  const buffer = Buffer.from(body ?? '')
  return {
    method,
    headers: { 'content-type': 'application/json', 'content-length': String(buffer.length), ...headers },
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() { yield buffer },
  }
}

function response() {
  return {
    destroyed: false,
    writableEnded: false,
    writeHead(status) { this.status = status },
    end(body) { this.body = JSON.parse(body); this.writableEnded = true },
  }
}

{
  const res = response()
  await sendRoute.handler(request('POST', JSON.stringify({ text: 'hello' })), res)
  assert.equal(res.status, 200)
  assert.equal(res.body.status, 'confirmed')
  assert.deepEqual(sent.at(-1), { chat: 'p2p:test@im.wechat', text: 'hello' })
}

{
  const res = response()
  await sendRoute.handler(request('POST', JSON.stringify({ text: '' })), res)
  assert.equal(res.status, 400)
}

{
  const res = response()
  const req = request('POST', JSON.stringify({ text: 'hello' }), {})
  req.socket.remoteAddress = '203.0.113.9'
  await sendRoute.handler(req, res)
  assert.equal(res.status, 403)
}

{
  const res = response()
  await routes.get('/api/dsh-im-push/chats').handler(request('GET'), res)
  assert.equal(res.status, 200)
  assert.deepEqual(res.body.chats, ['p2p:test@im.wechat'])
}

console.log('smoke: all assertions passed')

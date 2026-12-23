import assert from 'node:assert/strict'
import { apply } from '../index.js'

const SECRET = 'test-secret-0123456789'

function harness(config = { secret: SECRET }, imOverrides = {}) {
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
    ...imOverrides,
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
  apply(ctx, config)
  return { routes, sent, im }
}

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

// 1. routes and auth
{
  const { routes } = harness()
  assert.ok(routes.has('/api/dsh-im-push/send'))
  assert.ok(routes.has('/api/dsh-im-push/chats'))
  const sendRoute = routes.get('/api/dsh-im-push/send')
  assert.equal(sendRoute.auth({ headers: { 'x-push-secret': SECRET } }), 'anonymous')
  assert.equal(sendRoute.auth({ headers: { 'x-push-secret': 'wrong' } }), 'deny')
  assert.equal(sendRoute.auth({ headers: { authorization: `Bearer ${SECRET}` } }), 'anonymous')
  assert.equal(sendRoute.auth({ headers: {} }), 'deny')
}

// 2. successful send resolves chat from session bindings
{
  const { routes, sent } = harness()
  const res = response()
  await routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello' })), res)
  assert.equal(res.status, 200)
  assert.equal(res.body.status, 'confirmed')
  assert.deepEqual(sent.at(-1), { chat: 'p2p:test@im.wechat', text: 'hello' })
}

// 3. explicit chatKey wins
{
  const { routes, sent } = harness({ secret: SECRET, chatKey: 'p2p:fixed@im.wechat' })
  const res = response()
  await routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hi' })), res)
  assert.equal(res.status, 200)
  assert.equal(sent.at(-1).chat, 'p2p:fixed@im.wechat')
}

// 4. invalid input
{
  const { routes } = harness()
  const route = routes.get('/api/dsh-im-push/send')
  for (const [payload, status] of [
    [JSON.stringify({ text: '' }), 400],
    [JSON.stringify({ text: 'x'.repeat(4001) }), 400],
    ['not-json', 400],
    [JSON.stringify({ noText: true }), 400],
  ]) {
    const res = response()
    await route.handler(request('POST', payload), res)
    assert.equal(res.status, status, `payload ${payload.slice(0, 20)}`)
  }
}

// 5. method and content limits
{
  const { routes } = harness({ secret: SECRET, maxBodyBytes: 16 })
  const route = routes.get('/api/dsh-im-push/send')
  const wrongMethod = response()
  await route.handler(request('GET'), wrongMethod)
  assert.equal(wrongMethod.status, 405)
  const tooLarge = response()
  await route.handler(request('POST', JSON.stringify({ text: 'x'.repeat(100) })), tooLarge)
  assert.equal(tooLarge.status, 413)
}

// 6. remote caller refused by default
{
  const { routes } = harness()
  const req = request('POST', JSON.stringify({ text: 'hello' }))
  req.socket.remoteAddress = '203.0.113.9'
  const res = response()
  await routes.get('/api/dsh-im-push/send').handler(req, res)
  assert.equal(res.status, 403)
}

// 7. not configured: routes exist but answer 503
{
  const { routes } = harness({ secret: '' })
  for (const path of ['/api/dsh-im-push/send', '/api/dsh-im-push/chats']) {
    const res = response()
    await routes.get(path).handler(request(path.endsWith('send') ? 'POST' : 'GET', JSON.stringify({ text: 'x' })), res)
    assert.equal(res.status, 503)
    assert.equal(res.body.error.code, 'not-configured')
  }
}

// 8. ambiguous chat
{
  const { routes } = harness({ secret: SECRET }, {
    status: () => ({
      sessions: [
        { sessionId: 's1', key: 'k1', owner: 'o', bindings: [{ chat: 'p2p:a@im.wechat', writable: true }] },
        { sessionId: 's2', key: 'k2', owner: 'o', bindings: [{ chat: 'p2p:b@im.wechat', writable: true }] },
      ],
      bots: [],
      sources: [],
    }),
  })
  const res = response()
  await routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello' })), res)
  assert.equal(res.status, 409)
  assert.equal(res.body.error.code, 'chat-ambiguous')
  assert.deepEqual(res.body.error.candidates.sort(), ['p2p:a@im.wechat', 'p2p:b@im.wechat'])
}

// 9. match narrows the candidates
{
  const { routes, sent } = harness({ secret: SECRET, match: 'b@' }, {
    status: () => ({
      sessions: [
        { sessionId: 's1', key: 'k1', owner: 'o', bindings: [{ chat: 'p2p:a@im.wechat', writable: true }] },
        { sessionId: 's2', key: 'k2', owner: 'o', bindings: [{ chat: 'p2p:b@im.wechat', writable: true }] },
      ],
      bots: [],
      sources: [],
    }),
  })
  const res = response()
  await routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello' })), res)
  assert.equal(res.status, 200)
  assert.equal(sent.at(-1).chat, 'p2p:b@im.wechat')
}

// 10. IM service missing
{
  const { routes } = harness({ secret: SECRET }, undefined)
  const ctxWithoutIm = routes
  assert.ok(ctxWithoutIm)
  const res = response()
  // Rebuild with a harness whose ctx.get('im') is undefined.
  const routes2 = new Map()
  apply({
    get: () => undefined,
    effect: fn => { fn(); return () => {} },
    webServer: { register: route => { routes2.set(route.path, route); return () => routes2.delete(route.path) } },
  }, { secret: SECRET })
  await routes2.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello' })), res)
  assert.equal(res.status, 503)
  assert.equal(res.body.error.code, 'im-unavailable')
}

// 11. chat discovery
{
  const { routes } = harness()
  const res = response()
  await routes.get('/api/dsh-im-push/chats').handler(request('GET'), res)
  assert.equal(res.status, 200)
  assert.deepEqual(res.body.chats, ['p2p:test@im.wechat'])
  assert.equal(res.body.sources[0].id, 'wx-source')
}

console.log('smoke: all assertions passed')

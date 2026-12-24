import assert from 'node:assert/strict'
import { apply, inject } from '../index.js'

assert.deepEqual(inject, ['webServer', 'dshIm'], 'the routes need the web server and the dshIm delivery service')

const SECRET = 'test-secret-0123456789'

function contextWith(services) {
  const routes = new Map()
  const ctx = {
    get: name => services[name],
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
  return { ctx, routes }
}

function harness(config = { secret: SECRET }, dshImOverrides = {}) {
  const sent = []
  const dshIm = {
    listBots: async () => [{ botId: 'wx_test', channel: 'weixin' }],
    listTargets: async () => [{
      targetId: 'p2p:test',
      name: 'Test',
      kind: 'user',
      route: { toUserId: 'test@im.wechat' },
    }],
    send: async (botId, targetId, text) => {
      sent.push({ botId, targetId, text })
      return { sent: true }
    },
    ...dshImOverrides,
  }
  const { ctx, routes } = contextWith({ dshIm })
  apply(ctx, config)
  return { routes, sent, dshIm }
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
  const chatsRoute = routes.get('/api/dsh-im-push/chats')
  assert.equal(chatsRoute.auth({ headers: { 'x-push-secret': SECRET } }), 'anonymous')
  assert.equal(chatsRoute.auth({ headers: { 'x-push-secret': 'wrong' } }), 'required')
  assert.equal(chatsRoute.auth({ headers: {} }), 'required')
}

// 2. successful send resolves the single target
{
  const { routes, sent } = harness()
  const res = response()
  await routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello' })), res)
  assert.equal(res.status, 200)
  assert.equal(res.body.sent, true)
  assert.deepEqual(sent.at(-1), { botId: 'wx_test', targetId: 'p2p:test', text: 'hello' })
}

// 3. the request target selects one of several targets
{
  const { routes, sent } = harness({ secret: SECRET }, {
    listTargets: async () => [
      { targetId: 'p2p:test', kind: 'user', route: {} },
      { targetId: 'p2p:fixed', kind: 'user', route: {} },
    ],
  })
  const route = routes.get('/api/dsh-im-push/send')
  const res = response()
  await route.handler(request('POST', JSON.stringify({ text: 'hi', target: 'p2p:fixed' })), res)
  assert.equal(res.status, 200)
  assert.equal(sent.at(-1).targetId, 'p2p:fixed')

  const qualified = response()
  await route.handler(request('POST', JSON.stringify({ text: 'hi', target: 'wx_test/p2p:test' })), qualified)
  assert.equal(qualified.status, 200)
  assert.equal(sent.at(-1).targetId, 'p2p:test')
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

// 8. ambiguous targets are refused and the request target selects one
{
  const targets = [
    { targetId: 'p2p:a', kind: 'user', route: {} },
    { targetId: 'p2p:b', kind: 'user', route: {} },
  ]
  const ambiguous = harness({ secret: SECRET }, { listTargets: async () => targets })
  const refused = response()
  await ambiguous.routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello' })), refused)
  assert.equal(refused.status, 409)
  assert.equal(refused.body.error.code, 'chat-ambiguous')
  assert.deepEqual(refused.body.error.candidates.sort(), ['wx_test/p2p:a', 'wx_test/p2p:b'])

  const narrowed = harness({ secret: SECRET }, { listTargets: async () => targets })
  const res = response()
  await narrowed.routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello', target: 'p2p:b' })), res)
  assert.equal(res.status, 200)
  assert.equal(narrowed.sent.at(-1).targetId, 'p2p:b')

  const unknown = response()
  await narrowed.routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello', target: 'p2p:missing' })), unknown)
  assert.equal(unknown.status, 404)
  assert.equal(unknown.body.error.code, 'chat-unresolved')
  assert.deepEqual(unknown.body.error.candidates.sort(), ['wx_test/p2p:a', 'wx_test/p2p:b'])
}

// 9. the delivery error code becomes the HTTP status
{
  const { routes } = harness({ secret: SECRET }, {
    send: async () => {
      throw Object.assign(new Error('Unknown target'), { code: 'unknown-target' })
    },
  })
  const res = response()
  await routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello' })), res)
  assert.equal(res.status, 404)
  assert.equal(res.body.error.code, 'unknown-target')
}

// 10. dshIm missing
{
  const { ctx, routes } = contextWith({})
  apply(ctx, { secret: SECRET })
  const res = response()
  await routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello' })), res)
  assert.equal(res.status, 503)
  assert.equal(res.body.error.code, 'im-unavailable')
}

// 11. target discovery
{
  const { routes } = harness()
  const res = response()
  await routes.get('/api/dsh-im-push/chats').handler(request('GET'), res)
  assert.equal(res.status, 200)
  assert.deepEqual(res.body.targets.map(target => target.targetId), ['p2p:test'])
  assert.deepEqual(res.body.bots, [{ botId: 'wx_test', channel: 'weixin' }])
  assert.deepEqual(res.body.failures, [])
}

// 12. volatile config references are read per request
{
  let secret = ''
  const { routes } = harness({ secret: { get: () => secret } })
  const route = routes.get('/api/dsh-im-push/send')
  const unconfigured = response()
  await route.handler(request('POST', JSON.stringify({ text: 'hello' })), unconfigured)
  assert.equal(unconfigured.status, 503)
  assert.equal(unconfigured.body.error.code, 'not-configured')

  secret = SECRET
  assert.equal(route.auth({ headers: { 'x-push-secret': 'wrong' } }), 'deny')
  assert.equal(route.auth({ headers: { 'x-push-secret': SECRET } }), 'anonymous')
  const sent = response()
  await route.handler(request('POST', JSON.stringify({ text: 'hello' })), sent)
  assert.equal(sent.status, 200)
  assert.equal(sent.body.sent, true)
}

// 13. a too-short secret leaves the bridge unconfigured
{
  const { routes } = harness({ secret: 'short' })
  const res = response()
  await routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hello' })), res)
  assert.equal(res.status, 503)
  assert.equal(res.body.error.code, 'not-configured')
}

// 14. alias resolves to a configured target
{
  const { routes, sent } = harness({
    secret: SECRET,
    aliases: [{ name: 'wechat-pf', bot: 'wx_test', target: 'p2p:test' }],
  }, {
    listTargets: async () => [
      { targetId: 'p2p:test', kind: 'user', route: {} },
      { targetId: 'p2p:other', kind: 'user', route: {} },
    ],
  })
  const res = response()
  await routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hi', alias: 'wechat-pf' })), res)
  assert.equal(res.status, 200)
  assert.deepEqual(sent.at(-1), { botId: 'wx_test', targetId: 'p2p:test', text: 'hi' })

  const missing = response()
  await routes.get('/api/dsh-im-push/send').handler(request('POST', JSON.stringify({ text: 'hi', alias: 'nope' })), missing)
  assert.equal(missing.status, 404)
  assert.equal(missing.body.error.code, 'alias-not-found')

  const chats = response()
  await routes.get('/api/dsh-im-push/chats').handler(request('GET'), chats)
  assert.deepEqual(chats.body.aliases, [{ name: 'wechat-pf', bot: 'wx_test', target: 'p2p:test' }])
}

console.log('smoke: all assertions passed')

import { timingSafeEqual } from 'node:crypto'

let Config
try {
  const { default: z } = await import('@deepseek-ai/schemastery')
  Config = z.object({
    path: z.string().default('/api/dsh-im-push'),
    secret: z.string().default(''),
    chatKey: z.string().default(''),
    match: z.string().default(''),
    allowRemote: z.boolean().default(false),
    maxBodyBytes: z.number().default(64 * 1024),
  })
} catch {
  // Without schemastery the row config still works as plain data; only the UI form is missing.
}
export { Config }

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const MAX_TEXT_CHARS = 4000

const DEFAULTS = Object.freeze({
  path: '/api/dsh-im-push',
  secret: '',
  chatKey: '',
  match: '',
  allowRemote: false,
  maxBodyBytes: 64 * 1024,
})

class RequestError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
    this.code = code
  }
}

function json(response, status, value, headers = {}) {
  if (response.destroyed || response.writableEnded) return
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    ...headers,
  })
  response.end(body)
}

function headerValue(headers, name) {
  if (!headers) return undefined
  if (typeof headers.get === 'function') return headers.get(name) ?? undefined
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) return Array.isArray(value) ? value[0] : value
  }
  return undefined
}

function bearer(headers) {
  const value = headerValue(headers, 'authorization')
  if (typeof value !== 'string') return undefined
  const match = /^Bearer\s+(.+)$/i.exec(value.trim())
  return match?.[1]
}

function safeEqual(provided, expected) {
  if (typeof provided !== 'string' || provided === '') return false
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

async function readJson(request, limit) {
  const declared = Number(request.headers['content-length'])
  if (Number.isFinite(declared) && declared > limit) throw new RequestError(413, 'payload-too-large')

  const chunks = []
  let length = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    length += buffer.length
    if (length > limit) throw new RequestError(413, 'payload-too-large')
    chunks.push(buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks, length).toString('utf8'))
  } catch {
    throw new RequestError(400, 'invalid-json')
  }
}

function remoteAllowed(request, config) {
  if (config.allowRemote) return true
  const address = request.socket?.remoteAddress
  return typeof address === 'string' && LOOPBACK.has(address)
}

function resolveChat(im, config) {
  if (config.chatKey) return config.chatKey

  const keys = new Set()
  for (const session of im.status().sessions ?? []) {
    for (const binding of session.bindings ?? []) keys.add(String(binding.chat))
  }
  let candidates = [...keys]
  if (config.match) candidates = candidates.filter(key => key.includes(config.match))
  if (candidates.length === 1) return candidates[0]

  const error = new Error(candidates.length
    ? 'Multiple chats match; set config.chatKey.'
    : 'No chat found; chat with the bot once, or set config.chatKey.')
  error.code = candidates.length ? 'chat-ambiguous' : 'chat-unresolved'
  error.candidates = candidates
  throw error
}

function statusOf(result) {
  switch (result?.status) {
    case 'confirmed': return 200
    case 'uncertain': return 202
    case 'partial': return 207
    default: return 502
  }
}

export function apply(ctx, config = {}) {
  const settings = { ...DEFAULTS, ...config }
  if (settings.secret !== '' && (typeof settings.secret !== 'string' || settings.secret.length < 16)) {
    throw new Error('im-push-bridge: config.secret must be at least 16 characters when set')
  }
  if (typeof settings.path !== 'string' || !settings.path.startsWith('/')) {
    throw new Error('im-push-bridge: config.path must start with "/"')
  }

  const base = settings.path.replace(/\/+$/, '')
  const authorize = (request) => {
    if (!settings.secret) return 'anonymous'
    const provided = headerValue(request.headers, 'x-push-secret') ?? bearer(request.headers)
    return safeEqual(provided, settings.secret) ? 'anonymous' : 'deny'
  }

  const notConfigured = (response) => json(response, 503, {
    error: { code: 'not-configured', message: 'Set config.secret in the plugin configuration first.' },
  })

  const send = async (request, response) => {
    if (!remoteAllowed(request, settings)) {
      json(response, 403, { error: { code: 'forbidden', message: 'Remote callers are disabled.' } })
      return
    }
    if (!settings.secret) {
      notConfigured(response)
      return
    }
    if (request.method !== 'POST') {
      json(response, 405, { error: { code: 'method-not-allowed', message: 'Use POST.' } }, { allow: 'POST' })
      return
    }

    const im = ctx.get('im')
    if (!im) {
      json(response, 503, { error: { code: 'im-unavailable', message: 'The IM host is not available.' } })
      return
    }

    let payload
    try {
      payload = await readJson(request, settings.maxBodyBytes)
    } catch (error) {
      if (error instanceof RequestError) {
        json(response, error.status, { error: { code: error.code, message: error.code } })
        return
      }
      throw error
    }

    const text = payload?.text
    if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_TEXT_CHARS) {
      json(response, 400, {
        error: { code: 'invalid-text', message: `text must be a non-empty string of at most ${MAX_TEXT_CHARS} characters` },
      })
      return
    }

    let chat
    try {
      chat = resolveChat(im, settings)
    } catch (error) {
      json(response, 409, {
        error: { code: error.code, message: error.message, candidates: error.candidates ?? [] },
      })
      return
    }

    try {
      const result = await im.send(chat, text)
      json(response, statusOf(result), {
        status: result?.status ?? 'unknown',
        sent: result?.status === 'confirmed',
        messageKey: result?.message?.key ? String(result.message.key) : undefined,
      })
    } catch (error) {
      json(response, 502, {
        error: { code: error?.code ?? 'send-failed', message: String(error?.message ?? error) },
      })
    }
  }

  const chats = async (request, response) => {
    if (!remoteAllowed(request, settings)) {
      json(response, 403, { error: { code: 'forbidden', message: 'Remote callers are disabled.' } })
      return
    }
    if (!settings.secret) {
      notConfigured(response)
      return
    }
    if (request.method !== 'GET') {
      json(response, 405, { error: { code: 'method-not-allowed', message: 'Use GET.' } }, { allow: 'GET' })
      return
    }

    const im = ctx.get('im')
    if (!im) {
      json(response, 503, { error: { code: 'im-unavailable', message: 'The IM host is not available.' } })
      return
    }

    const status = im.status()
    const sessions = (status.sessions ?? []).map(session => ({
      sessionId: String(session.sessionId),
      key: session.key,
      owner: session.owner,
      bindings: (session.bindings ?? []).map(binding => ({
        chat: String(binding.chat),
        writable: binding.writable,
        home: binding.home ?? false,
        thread: binding.thread,
      })),
    }))
    json(response, 200, {
      configuredChat: settings.chatKey || null,
      match: settings.match || null,
      chats: [...new Set(sessions.flatMap(session => session.bindings.map(binding => binding.chat)))],
      bots: status.bots ?? [],
      sources: (status.sources ?? []).map(source => ({
        id: source.id,
        bot: source.bot,
        chats: source.chats ?? [],
        users: source.users ?? [],
        writable: source.writable,
      })),
      sessions,
    })
  }

  return ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({ kind: 'exact', path: `${base}/send`, auth: authorize, handler: send }),
      ctx.webServer.register({ kind: 'exact', path: `${base}/chats`, auth: authorize, handler: chats }),
    ]
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, 'im-push-bridge: http routes')
}

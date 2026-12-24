import { timingSafeEqual } from 'node:crypto'

let Config
try {
  const { default: z } = await import('@deepseek-ai/schemastery')
  Config = z.object({
    path: z.string().default('/api/dsh-im-push'),
    secret: z.string().default('').role('secret').volatile(),
    aliases: z.array(z.object({
      name: z.string().default(''),
      bot: z.string().default(''),
      target: z.string().default(''),
    })).default([]).volatile(),
    allowRemote: z.boolean().default(false),
    maxBodyBytes: z.number().default(64 * 1024),
  })
} catch {
  // Without schemastery the row config still works as plain data; only the UI form is missing.
}
export { Config }

export const inject = ['webServer', 'dshIm']

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const MAX_TEXT_CHARS = 4000

const DEFAULTS = Object.freeze({
  path: '/api/dsh-im-push',
  secret: '',
  aliases: [],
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

// HTTP status of one @xmanrui/dsh-im delivery error code.
const DELIVERY_STATUS = Object.freeze({
  'bad-request': 400,
  'unknown-bot': 404,
  'unknown-target': 404,
  'target-conflict': 409,
  'invalid-target': 422,
  'bot-not-connected': 503,
  'target-rejected': 422,
  'delivery-failed': 502,
  cancelled: 408,
})

function targetLabel(botId, target) {
  return `${botId}/${String(target?.targetId ?? '')}`
}

/** Every delivery target of every mounted bot, as `{ botId, channel, ...target }`. */
async function dshImTargets(host) {
  const bots = await host.listBots()
  const targets = []
  const failures = []
  for (const bot of bots ?? []) {
    try {
      const list = await host.listTargets(bot.botId)
      for (const target of list ?? []) targets.push({ botId: bot.botId, channel: bot.channel, ...target })
    } catch (error) {
      failures.push({ botId: bot.botId, code: error?.code ?? 'list-failed', message: String(error?.message ?? error) })
    }
  }
  return { bots: bots ?? [], targets, failures }
}

function normalizeAliases(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    const bot = typeof item.bot === 'string' ? item.bot.trim() : ''
    const target = typeof item.target === 'string' ? item.target.trim() : ''
    if (!name) continue
    out.push({ name, bot, target })
  }
  return out
}

/** Read the requested destination from one send payload: `alias`, or `target` (optionally `botId/targetId`) and `bot`. */
function requestedTarget(payload, settings) {
  const aliasName = typeof payload?.alias === 'string' ? payload.alias.trim() : ''
  const aliases = normalizeAliases(settings.aliases)
  const alias = aliasName ? aliases.find(item => item.name === aliasName) : undefined
  if (aliasName && !alias) {
    const error = new Error(`Unknown alias: ${aliasName}`)
    error.code = 'alias-not-found'
    error.status = 404
    error.candidates = aliases.map(item => item.name)
    throw error
  }

  const bot = typeof payload?.bot === 'string' && payload.bot.trim() !== ''
    ? payload.bot.trim()
    : (alias?.bot || '')
  let target = typeof payload?.target === 'string' && payload.target.trim() !== ''
    ? payload.target.trim()
    : (alias?.target || '')
  let botId = bot
  if (botId === '' && target.includes('/')) {
    const [head, ...rest] = target.split('/')
    botId = head
    target = rest.join('/')
  }
  return {
    bot: botId === '' ? undefined : botId,
    target: target === '' ? undefined : target,
    alias: aliasName || undefined,
  }
}

/** Resolve the one delivery target the request asks for; without an explicit target only a unique one is used. */
async function resolveDshImTarget(host, wanted) {
  const { targets } = await dshImTargets(host)
  let candidates = targets
  if (wanted.bot) candidates = candidates.filter(target => target.botId === wanted.bot)
  if (wanted.target) candidates = candidates.filter(target => target.targetId === wanted.target)
  if (candidates.length === 1) return candidates[0]

  const error = new Error(candidates.length
    ? 'Multiple targets match; pass bot and target explicitly.'
    : 'No target found; call GET /chats for the available targets.')
  error.code = candidates.length ? 'chat-ambiguous' : 'chat-unresolved'
  error.status = wanted.target !== undefined && candidates.length === 0 ? 404 : 409
  error.candidates = (candidates.length ? candidates : targets).map(target => targetLabel(target.botId, target))
  throw error
}

/** Read one Config field: a volatile field is a live reference, an ordinary field its value. */
function fieldValue(field, fallback) {
  if (field === undefined || field === null) return fallback
  if (typeof field === 'object' && typeof field.get === 'function') return field.get() ?? fallback
  return field
}

export function apply(ctx, config = {}) {
  const read = () => ({
    path: fieldValue(config.path, DEFAULTS.path),
    secret: fieldValue(config.secret, DEFAULTS.secret),
    aliases: normalizeAliases(fieldValue(config.aliases, DEFAULTS.aliases)),
    allowRemote: fieldValue(config.allowRemote, DEFAULTS.allowRemote),
    maxBodyBytes: fieldValue(config.maxBodyBytes, DEFAULTS.maxBodyBytes),
  })

  const initial = read()
  if (typeof initial.path !== 'string' || !initial.path.startsWith('/')) {
    throw new Error('im-push-bridge: config.path must start with "/"')
  }

  const base = initial.path.replace(/\/+$/, '')
  const usableSecret = settings => (typeof settings.secret === 'string' && settings.secret.length >= 16 ? settings.secret : '')
  const authorizeSend = (request) => {
    const secret = usableSecret(read())
    if (!secret) return 'anonymous'
    const provided = headerValue(request.headers, 'x-push-secret') ?? bearer(request.headers)
    return safeEqual(provided, secret) ? 'anonymous' : 'deny'
  }
  // /chats is read-only: allow secret holders (external scripts) or DSH-authenticated web users (UI).
  const authorizeChats = (request) => {
    const secret = usableSecret(read())
    const provided = headerValue(request.headers, 'x-push-secret') ?? bearer(request.headers)
    if (secret && safeEqual(provided, secret)) return 'anonymous'
    return 'required'
  }

  const notConfigured = (response) => json(response, 503, {
    error: { code: 'not-configured', message: 'Set config.secret (at least 16 characters) in the plugin configuration first.' },
  })

  const send = async (request, response) => {
    const settings = read()
    if (!remoteAllowed(request, settings)) {
      json(response, 403, { error: { code: 'forbidden', message: 'Remote callers are disabled.' } })
      return
    }
    if (!usableSecret(settings)) {
      notConfigured(response)
      return
    }
    if (request.method !== 'POST') {
      json(response, 405, { error: { code: 'method-not-allowed', message: 'Use POST.' } }, { allow: 'POST' })
      return
    }

    const host = ctx.get('dshIm')
    if (!host) {
      json(response, 503, { error: { code: 'im-unavailable', message: 'The dshIm delivery service is not available.' } })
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

    let target
    try {
      target = await resolveDshImTarget(host, requestedTarget(payload, settings))
    } catch (error) {
      json(response, error.status ?? 409, {
        error: { code: error.code, message: error.message, candidates: error.candidates ?? [] },
      })
      return
    }

    try {
      const result = await host.send(target.botId, target.targetId, text, {})
      json(response, 200, {
        status: 'confirmed',
        sent: result?.sent === true,
        botId: target.botId,
        targetId: target.targetId,
      })
    } catch (error) {
      json(response, DELIVERY_STATUS[error?.code] ?? 502, {
        error: { code: error?.code ?? 'send-failed', message: String(error?.message ?? error) },
      })
    }
  }

  const chats = async (request, response) => {
    const settings = read()
    if (!remoteAllowed(request, settings)) {
      json(response, 403, { error: { code: 'forbidden', message: 'Remote callers are disabled.' } })
      return
    }
    if (!usableSecret(settings)) {
      notConfigured(response)
      return
    }
    if (request.method !== 'GET') {
      json(response, 405, { error: { code: 'method-not-allowed', message: 'Use GET.' } }, { allow: 'GET' })
      return
    }

    const host = ctx.get('dshIm')
    if (!host) {
      json(response, 503, { error: { code: 'im-unavailable', message: 'The dshIm delivery service is not available.' } })
      return
    }

    let listed
    try {
      listed = await dshImTargets(host)
    } catch (error) {
      json(response, DELIVERY_STATUS[error?.code] ?? 502, {
        error: { code: error?.code ?? 'list-failed', message: String(error?.message ?? error) },
      })
      return
    }
    json(response, 200, {
      bots: listed.bots,
      aliases: normalizeAliases(settings.aliases),
      targets: listed.targets.map(target => ({
        botId: target.botId,
        channel: target.channel,
        targetId: target.targetId,
        name: target.name,
        kind: target.kind,
        route: target.route,
        sessionSync: target.sessionSync,
      })),
      failures: listed.failures,
    })
  }

  return ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({ kind: 'exact', path: `${base}/send`, auth: authorizeSend, handler: send }),
      ctx.webServer.register({ kind: 'exact', path: `${base}/chats`, auth: authorizeChats, handler: chats }),
    ]
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, 'im-push-bridge: http routes')
}

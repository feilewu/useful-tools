window.__ModuleLoader__.load({
  id: '@local/im-push-bridge',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'imPushBridge'
    const SLOT = 'plugins.row.config'
    const ROW_KEY = '@local/im-push-bridge#im-push-bridge'

    const en = {
      summary: 'IM push bridge configuration',
      hint: 'The HTTP endpoints answer 503 until a shared secret of at least 16 characters is set.',
      secret: 'Shared secret',
      secretPlaceholder: 'At least 16 characters',
      secretHint: 'Leave blank to keep the stored secret. It is write-only: the page never receives it.',
      secretClear: 'Clear secret',
      chatKey: 'Chat key',
      chatKeyHint: 'targetId or botId/targetId. Leave blank to resolve the target from the IM delivery targets.',
      match: 'Chat match',
      matchHint: 'Substring that narrows the candidate targets when no chat key is set.',
      allowRemote: 'Allow non-loopback callers',
      allowRemoteHint: 'Behind a reverse proxy every request looks loopback, so the secret is the real gate.',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved',
      refused: 'The Host refused the change',
      failed: 'Save failed',
      loading: 'Loading configuration…',
      unavailable: 'This configuration is not available in this Web page.',
      readOnly: 'The configuration document is read-only.',
    }

    const zh = {
      summary: 'IM 推送桥配置',
      hint: '设置至少 16 个字符的共享密钥后，HTTP 接口才可用；否则返回 503。',
      secret: '共享密钥',
      secretPlaceholder: '至少 16 个字符',
      secretHint: '留空表示保留已保存的密钥。密钥只写不读：页面永远不会收到它。',
      secretClear: '清除密钥',
      chatKey: 'Chat key',
      chatKeyHint: 'targetId 或 botId/targetId；留空时从 IM 投递目标里自动解析。',
      match: 'Chat 匹配',
      matchHint: '未设置 chatKey 时，用该子串筛选候选 target。',
      allowRemote: '允许非回环来源',
      allowRemoteHint: '经反向代理时所有请求都显示为回环地址，因此密钥才是真正的门禁。',
      save: '保存',
      saving: '保存中…',
      saved: '已保存',
      refused: 'Host 拒绝了这次修改',
      failed: '保存失败',
      loading: '正在读取配置…',
      unavailable: '此配置在当前 Web 页面不可用。',
      readOnly: '配置文件只读。',
    }

    const inputStyle = {
      width: '100%',
      boxSizing: 'border-box',
      font: 'inherit',
      fontSize: 13,
      color: 'inherit',
      background: 'var(--dsw-alias-bg-layer-2, transparent)',
      border: '1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.4))',
      borderRadius: 8,
      padding: '6px 8px',
    }

    function button(props) {
      const { style, ...rest } = props
      return h('button', {
        type: 'button',
        ...rest,
        style: {
          font: 'inherit',
          fontSize: 13,
          color: 'inherit',
          background: 'var(--dsw-alias-bg-layer-2, transparent)',
          border: '1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.4))',
          borderRadius: 8,
          padding: '6px 12px',
          cursor: rest.disabled ? 'default' : 'pointer',
          opacity: rest.disabled ? 0.6 : 1,
          ...style,
        },
      })
    }

    function field(label, hint, control) {
      return h('div', { style: { display: 'grid', gap: 4 } },
        h('label', { style: { display: 'grid', gap: 4, fontSize: 13 } },
          h('span', { style: { fontWeight: 500 } }, label),
          control,
        ),
        hint === undefined ? null : h('span', { style: { fontSize: 12, opacity: 0.65 } }, hint),
      )
    }

    function ImPushBridgeConfig(props) {
      const { view, form, t } = props
      const state = form === undefined ? undefined : form.state
      const value = state === undefined || state.value === undefined ? {} : state.value
      const [secret, setSecret] = React.useState('')
      const [chatKey, setChatKey] = React.useState(value.chatKey ?? '')
      const [match, setMatch] = React.useState(value.match ?? '')
      const [allowRemote, setAllowRemote] = React.useState(value.allowRemote === true)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)

      const revision = state === undefined ? undefined : state.revision
      React.useEffect(() => {
        setChatKey(value.chatKey ?? '')
        setMatch(value.match ?? '')
        setAllowRemote(value.allowRemote === true)
      }, [revision])

      if (view === 'summary') return h('span', null, t('summary'))
      if (form === undefined) return h('p', { style: { margin: 0, opacity: 0.75 } }, t('unavailable'))
      if (state.status === 'loading') return h('p', { style: { margin: 0, opacity: 0.75 } }, t('loading'))
      if (state.status === 'unavailable') return h('p', { style: { margin: 0, opacity: 0.75 } }, t('unavailable'))

      const secretInvalid = secret !== '' && secret.length < 16
      const disabled = busy || state.writable === false
      const run = async ops => {
        setBusy(true)
        setNotice(null)
        try {
          const ok = await form.mutate(ops, state.revision)
          setNotice(ok ? t('saved') : t('refused'))
          if (ok) setSecret('')
        } catch (error) {
          setNotice(`${t('failed')}: ${String(error !== null && typeof error === 'object' && error.message !== undefined ? error.message : error)}`)
        } finally {
          setBusy(false)
        }
      }
      const save = () => {
        const ops = []
        if (secret !== '') ops.push({ op: 'set', path: ['secret'], value: secret })
        ops.push({ op: 'set', path: ['chatKey'], value: chatKey })
        ops.push({ op: 'set', path: ['match'], value: match })
        ops.push({ op: 'set', path: ['allowRemote'], value: allowRemote })
        return run(ops)
      }

      return h('div', { style: { display: 'grid', gap: 14, maxWidth: 560 } },
        h('p', { style: { margin: 0, fontSize: 13, opacity: 0.75 } }, t('hint')),
        field(t('secret'), t('secretHint'),
          h('input', {
            type: 'password',
            autoComplete: 'new-password',
            value: secret,
            placeholder: t('secretPlaceholder'),
            disabled,
            onChange: event => setSecret(event.target.value),
            style: inputStyle,
          })),
        field(t('chatKey'), t('chatKeyHint'),
          h('input', {
            type: 'text',
            value: chatKey,
            disabled,
            onChange: event => setChatKey(event.target.value),
            style: inputStyle,
          })),
        field(t('match'), t('matchHint'),
          h('input', {
            type: 'text',
            value: match,
            disabled,
            onChange: event => setMatch(event.target.value),
            style: inputStyle,
          })),
        h('div', { style: { display: 'grid', gap: 4 } },
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 } },
            h('input', {
              type: 'checkbox',
              checked: allowRemote,
              disabled,
              onChange: event => setAllowRemote(event.target.checked),
            }),
            t('allowRemote'),
          ),
          h('span', { style: { fontSize: 12, opacity: 0.65 } }, t('allowRemoteHint')),
        ),
        state.writable === false ? h('p', { style: { margin: 0, fontSize: 12, opacity: 0.75 } }, t('readOnly')) : null,
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          button({ onClick: save, disabled: disabled || secretInvalid, children: busy ? t('saving') : t('save') }),
          button({ onClick: () => run([{ op: 'unset', path: ['secret'] }]), disabled, children: t('secretClear') }),
          notice === null ? null : h('span', { role: 'status', style: { fontSize: 12, opacity: 0.8 } }, notice),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, 'zh', zh), 'im-push-bridge: zh dictionary')
        ctx.effect(() => ctx.locale.register(NS, 'en', en), 'im-push-bridge: en dictionary')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
          key: ROW_KEY,
        }, props => h(ImPushBridgeConfig, { ...props, t })))
      },
    }
  },
})

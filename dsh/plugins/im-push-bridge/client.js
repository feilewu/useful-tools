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
      secretHint: 'Write-only: the page never receives the stored secret. Leave blank and save to keep it.',
      secretClear: 'Clear secret',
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
      secretHint: '只写字段：页面不会收到已保存的密钥。留空保存表示保持原值。',
      secretClear: '清除密钥',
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

    function ImPushBridgeConfig(props) {
      const { view, form, t } = props
      const state = form === undefined ? undefined : form.state
      const [secret, setSecret] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)

      if (view === 'summary') return h('span', null, t('summary'))
      if (form === undefined) return h('p', { style: { margin: 0, opacity: 0.75 } }, t('unavailable'))
      if (state.status === 'loading') return h('p', { style: { margin: 0, opacity: 0.75 } }, t('loading'))
      if (state.status === 'unavailable') return h('p', { style: { margin: 0, opacity: 0.75 } }, t('unavailable'))

      const invalid = secret.length < 16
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

      return h('div', { style: { display: 'grid', gap: 14, maxWidth: 560 } },
        h('p', { style: { margin: 0, fontSize: 13, opacity: 0.75 } }, t('hint')),
        h('div', { style: { display: 'grid', gap: 4 } },
          h('label', { style: { display: 'grid', gap: 4, fontSize: 13 } },
            h('span', { style: { fontWeight: 500 } }, t('secret')),
            h('input', {
              type: 'password',
              autoComplete: 'new-password',
              value: secret,
              placeholder: t('secretPlaceholder'),
              disabled,
              onChange: event => setSecret(event.target.value),
              style: inputStyle,
            }),
          ),
          h('span', { style: { fontSize: 12, opacity: 0.65 } }, t('secretHint')),
        ),
        state.writable === false ? h('p', { style: { margin: 0, fontSize: 12, opacity: 0.75 } }, t('readOnly')) : null,
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          button({
            onClick: () => run([{ op: 'set', path: ['secret'], value: secret }]),
            disabled: disabled || invalid,
            children: busy ? t('saving') : t('save'),
          }),
          button({
            onClick: () => run([{ op: 'unset', path: ['secret'] }]),
            disabled,
            children: t('secretClear'),
          }),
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

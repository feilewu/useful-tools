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
      save: 'Save secret',
      saving: 'Saving…',
      saved: 'Saved',
      refused: 'The Host refused the change',
      failed: 'Save failed',
      loading: 'Loading configuration…',
      unavailable: 'This configuration is not available in this Web page.',
      readOnly: 'The configuration document is read-only.',
      aliases: 'Aliases',
      aliasesHint: 'Aliases are generated from available IM targets. Edit the alias name, then save. Send with {"alias":"name","text":"..."}.',
      aliasName: 'Alias (editable)',
      aliasBot: 'botId',
      aliasTarget: 'targetId',
      aliasTargetName: 'Target',
      refresh: 'Refresh targets',
      refreshing: 'Refreshing…',
      saveAliases: 'Save aliases',
      testSend: 'Test send',
      testSending: 'Sending…',
      testOk: 'Sent',
      testFail: 'Failed',
      noTargets: 'No targets found. Make sure the IM bot has an active conversation, then refresh.',
      loadFailed: 'Failed to load targets',
    }

    const zh = {
      summary: 'IM 推送桥配置',
      hint: '设置至少 16 个字符的共享密钥后，HTTP 接口才可用；否则返回 503。',
      secret: '共享密钥',
      secretPlaceholder: '至少 16 个字符',
      secretHint: '只写字段：页面不会收到已保存的密钥。留空保存表示保持原值。',
      secretClear: '清除密钥',
      save: '保存密钥',
      saving: '保存中…',
      saved: '已保存',
      refused: 'Host 拒绝了这次修改',
      failed: '保存失败',
      loading: '正在读取配置…',
      unavailable: '此配置在当前 Web 页面不可用。',
      readOnly: '配置文件只读。',
      aliases: '别名',
      aliasesHint: '别名根据可用的 IM 目标自动生成；你只需要改别名名称，然后保存。发送时用 {"alias":"名字","text":"..."}。每行的测试按钮可发送一条默认测试消息。',
      aliasName: '别名（可修改）',
      aliasBot: 'botId',
      aliasTarget: 'targetId',
      aliasTargetName: '目标',
      refresh: '刷新目标',
      refreshing: '刷新中…',
      saveAliases: '保存别名',
      testSend: '测试发送',
      testSending: '发送中…',
      testOk: '已发送',
      testFail: '发送失败',
      noTargets: '没有找到目标。请确认 IM 机器人已有可用会话，然后刷新。',
      loadFailed: '加载目标失败',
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
      minWidth: 0,
    }
    const readonlyStyle = {
      ...inputStyle,
      opacity: 0.78,
      background: 'var(--dsw-alias-bg-layer-1, transparent)',
      cursor: 'default',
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

    function normalizeAliases(value) {
      if (!Array.isArray(value)) return []
      return value.map(item => ({
        name: typeof item?.name === 'string' ? item.name : '',
        bot: typeof item?.bot === 'string' ? item.bot : '',
        target: typeof item?.target === 'string' ? item.target : '',
      })).filter(item => item.name || item.bot || item.target)
    }

    function defaultAlias(target, index) {
      const tid = typeof target?.targetId === 'string' ? target.targetId : ''
      const suffix = tid.replace(/^tgt_/, '').slice(-6) || String(index + 1)
      return `target-${suffix}`
    }

    function mergeRows(targets, saved) {
      const used = new Set()
      return (Array.isArray(targets) ? targets : []).map((target, index) => {
        const bot = typeof target?.botId === 'string' ? target.botId : ''
        const tid = typeof target?.targetId === 'string' ? target.targetId : ''
        const found = saved.find(a => a.bot === bot && a.target === tid)
        let name = found?.name || defaultAlias(target, index)
        while (used.has(name)) name = `${name}-${index + 1}`
        used.add(name)
        return {
          name,
          bot,
          target: tid,
          targetName: typeof target?.name === 'string' ? target.name : '',
          channel: typeof target?.channel === 'string' ? target.channel : '',
        }
      })
    }

    async function loadTargets() {
      const res = await fetch('/api/dsh-im-push/chats', { credentials: 'same-origin' })
      const text = await res.text()
      let body
      try { body = text ? JSON.parse(text) : {} } catch { body = { raw: text } }
      if (!res.ok) {
        const msg = body?.error?.message || body?.error?.code || `HTTP ${res.status}`
        throw new Error(msg)
      }
      return Array.isArray(body.targets) ? body.targets : []
    }

    function ImPushBridgeConfig(props) {
      const { view, form, t } = props
      const state = form === undefined ? undefined : form.state
      const [secret, setSecret] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const [rows, setRows] = React.useState([])
      const [targetsLoaded, setTargetsLoaded] = React.useState(false)
      const [aliasNotice, setAliasNotice] = React.useState(null)
      const [aliasBusy, setAliasBusy] = React.useState(false)
      const [refreshing, setRefreshing] = React.useState(false)
      const [testState, setTestState] = React.useState({})

      const revision = state?.revision
      const savedAliases = React.useMemo(() => normalizeAliases(state?.value?.aliases), [revision])

      const refresh = React.useCallback(async (aliases) => {
        setRefreshing(true)
        setAliasNotice(null)
        try {
          const targets = await loadTargets()
          setRows(mergeRows(targets, aliases))
          setTargetsLoaded(true)
        } catch (error) {
          setAliasNotice(`${t('loadFailed')}: ${String(error?.message ?? error)}`)
          // Fall back to saved aliases so they remain editable.
          setRows(prev => prev.length ? prev : normalizeAliases(aliases).map((a, index) => ({
            name: a.name || `alias-${index + 1}`,
            bot: a.bot,
            target: a.target,
            targetName: '',
            channel: '',
          })))
          setTargetsLoaded(true)
        } finally {
          setRefreshing(false)
        }
      }, [t])

      React.useEffect(() => {
        refresh(savedAliases)
      }, [revision])

      if (view === 'summary') return h('span', null, t('summary'))
      if (form === undefined) return h('p', { style: { margin: 0, opacity: 0.75 } }, t('unavailable'))
      if (state.status === 'loading') return h('p', { style: { margin: 0, opacity: 0.75 } }, t('loading'))
      if (state.status === 'unavailable') return h('p', { style: { margin: 0, opacity: 0.75 } }, t('unavailable'))

      const invalid = secret.length < 16
      const disabled = busy || state.writable === false
      const aliasDisabled = aliasBusy || refreshing || state.writable === false

      const run = async (ops, onOk) => {
        setBusy(true)
        setNotice(null)
        try {
          const ok = await form.mutate(ops, state.revision)
          setNotice(ok ? t('saved') : t('refused'))
          if (ok && onOk) onOk()
        } catch (error) {
          setNotice(`${t('failed')}: ${String(error?.message ?? error)}`)
        } finally {
          setBusy(false)
        }
      }

      const saveAliases = async () => {
        setAliasBusy(true)
        setAliasNotice(null)
        try {
          const value = rows
            .map(r => ({ name: r.name.trim(), bot: r.bot, target: r.target }))
            .filter(r => r.name && r.bot && r.target)
          const ok = await form.mutate([{ op: 'set', path: ['aliases'], value }], state.revision)
          setAliasNotice(ok ? t('saved') : t('refused'))
        } catch (error) {
          setAliasNotice(`${t('failed')}: ${String(error?.message ?? error)}`)
        } finally {
          setAliasBusy(false)
        }
      }

      const testSend = async (aliasName) => {
        setTestState(s => ({ ...s, [aliasName]: 'sending' }))
        try {
          const res = await fetch('/api/dsh-im-push/send', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: 'DSH push-bridge 测试消息 ✅', alias: aliasName }),
          })
          const body = await res.json().catch(() => ({}))
          if (res.ok && body?.sent) {
            setTestState(s => ({ ...s, [aliasName]: 'ok' }))
          } else {
            setTestState(s => ({ ...s, [aliasName]: 'fail' }))
          }
        } catch {
          setTestState(s => ({ ...s, [aliasName]: 'fail' }))
        }
        setTimeout(() => setTestState(s => {
          const next = { ...s }
          delete next[aliasName]
          return next
        }), 3000)
      }

      return h('div', { style: { display: 'grid', gap: 18, maxWidth: 920 } },
        h('p', { style: { margin: 0, fontSize: 13, opacity: 0.75 } }, t('hint')),

        h('div', { style: { display: 'grid', gap: 10 } },
          h('div', { style: { fontSize: 14, fontWeight: 600 } }, t('secret')),
          h('div', { style: { display: 'grid', gap: 4, maxWidth: 560 } },
            h('input', {
              type: 'password',
              autoComplete: 'new-password',
              value: secret,
              placeholder: t('secretPlaceholder'),
              disabled,
              onChange: event => setSecret(event.target.value),
              style: inputStyle,
            }),
            h('span', { style: { fontSize: 12, opacity: 0.65 } }, t('secretHint')),
          ),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
            button({
              onClick: () => run([{ op: 'set', path: ['secret'], value: secret }], () => setSecret('')),
              disabled: disabled || invalid,
              children: busy ? t('saving') : t('save'),
            }),
            button({
              onClick: () => run([{ op: 'unset', path: ['secret'] }], () => setSecret('')),
              disabled,
              children: t('secretClear'),
            }),
            notice === null ? null : h('span', { role: 'status', style: { fontSize: 12, opacity: 0.8 } }, notice),
          ),
        ),

        h('div', { style: { height: 1, background: 'var(--dsw-alias-border-l2, rgba(128,128,128,0.25))' } }),

        h('div', { style: { display: 'grid', gap: 10 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
            h('div', { style: { fontSize: 14, fontWeight: 600 } }, t('aliases')),
            button({ disabled: refreshing || state.writable === false, onClick: () => refresh(savedAliases), children: refreshing ? t('refreshing') : t('refresh') }),
          ),
          h('p', { style: { margin: 0, fontSize: 12, opacity: 0.72, lineHeight: 1.5 } }, t('aliasesHint')),
          !targetsLoaded && rows.length === 0
            ? h('div', { style: { fontSize: 13, opacity: 0.65 } }, t('loading'))
            : rows.length === 0
              ? h('div', { style: { fontSize: 13, opacity: 0.65 } }, t('noTargets'))
              : h('div', { style: { display: 'grid', gap: 8 } },
                  h('div', {
                    style: {
                      display: 'grid',
                      gridTemplateColumns: 'minmax(120px,0.9fr) minmax(180px,1.4fr) minmax(140px,0.9fr) minmax(160px,1.2fr) auto',
                      gap: 8,
                      fontSize: 12,
                      opacity: 0.7,
                      padding: '0 2px',
                    },
                  },
                    h('span', null, t('aliasName')),
                    h('span', null, t('aliasBot')),
                    h('span', null, t('aliasTarget')),
                    h('span', null, t('aliasTargetName')),
                    h('span', null, ''),
                  ),
                  ...rows.map((item, index) => h('div', {
                    key: `${item.bot}/${item.target}`,
                    style: {
                      display: 'grid',
                      gridTemplateColumns: 'minmax(120px,0.9fr) minmax(180px,1.4fr) minmax(140px,0.9fr) minmax(160px,1.2fr) auto',
                      gap: 8,
                      alignItems: 'center',
                    },
                  },
                    h('input', {
                      value: item.name,
                      disabled: aliasDisabled,
                      placeholder: `alias-${index + 1}`,
                      onChange: e => setRows(list => list.map((r, i) => i === index ? { ...r, name: e.target.value } : r)),
                      style: inputStyle,
                    }),
                    h('input', { value: item.bot, readOnly: true, disabled: aliasDisabled, style: readonlyStyle }),
                    h('input', { value: item.target, readOnly: true, disabled: aliasDisabled, style: readonlyStyle }),
                    h('input', { value: item.targetName || item.channel || '', readOnly: true, disabled: aliasDisabled, style: readonlyStyle }),
                    button({
                      disabled: aliasDisabled,
                      onClick: () => testSend(item.name.trim()),
                      children: testState[item.name.trim()] === 'sending'
                        ? t('testSending')
                        : testState[item.name.trim()] === 'ok'
                          ? t('testOk')
                          : testState[item.name.trim()] === 'fail'
                            ? t('testFail')
                            : t('testSend'),
                    }),
                  )),
                ),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
            button({ disabled: aliasDisabled || rows.length === 0, onClick: saveAliases, children: aliasBusy ? t('saving') : t('saveAliases') }),
            aliasNotice === null ? null : h('span', { role: 'status', style: { fontSize: 12, opacity: 0.8 } }, aliasNotice),
          ),
        ),

        state.writable === false ? h('p', { style: { margin: 0, fontSize: 12, opacity: 0.75 } }, t('readOnly')) : null,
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

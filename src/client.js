/**
 * dsh-chat-delete — DSH Browser Client Module
 * - Adds native "删除会话" / "Delete Session" menu action to sidebar session rows (`target: 'session'`)
 *   and conversation headers (`target: 'sessionHeader'`).
 * - Renders a native confirmation modal in `shell.overlay` using DSH UI primitives.
 * - Cleanly clears the active view if the currently open session is deleted, refreshes session lists,
 *   and displays native toast feedback.
 * - Embeds the Settings & Batch Archived-Session Cleanup panel under "插件 → 我的 → dsh-chat-delete → 设置".
 */
window.__ModuleLoader__.load({
  id: 'dsh-chat-delete',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    var react = require('react')
    var h = react.createElement

    var primitives = null
    try {
      primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    } catch (e1) {
      try {
        primitives = require('@deepseek-ai/dsh-client-ui-primitives/client')
      } catch (e2) {
        primitives = null
      }
    }

    var NativeModal = primitives && typeof primitives.Modal === 'function' ? primitives.Modal : null
    var NativeButton = primitives && typeof primitives.Button === 'function' ? primitives.Button : null

    var PLUGIN_ID = 'dsh-chat-delete'
    var MOUNT_PATH = '/dsh-chat-delete'

    var HOST_TOKEN_KEYS = [
      '--dsw-alias-bg-base',
      '--dsw-alias-bg-layer-1',
      '--dsw-alias-bg-layer-2',
      '--dsw-alias-border-l2',
      '--dsw-alias-border-l3',
      '--dsw-alias-label-primary',
      '--dsw-alias-label-secondary',
      '--dsw-alias-label-tertiary',
      '--dsw-alias-interactive-bg-hover',
      '--dsw-alias-state-business-primary',
      '--dsw-alias-state-error-primary',
    ]

    function getService(ctx, key) {
      if (!ctx) return undefined
      try {
        if (typeof ctx.get === 'function') {
          var v = ctx.get(key)
          if (v !== undefined) return v
        }
        return ctx[key]
      } catch (e) {
        return undefined
      }
    }

    function normalizePrefix(raw) {
      var s = String(raw == null ? '' : raw).trim()
      if (!s || s === '/') return ''
      if (s.charAt(0) !== '/') s = '/' + s
      while (s.length > 1 && s.charAt(s.length - 1) === '/') s = s.slice(0, -1)
      return s === '/' ? '' : s
    }

    function resolvePluginUrl(subpath) {
      var suffix = subpath || '/'
      if (suffix.charAt(0) !== '/') suffix = '/' + suffix
      try {
        if (typeof window !== 'undefined' && typeof window.__DSH_BASE_PATH__ === 'string') {
          var explicitPrefix = normalizePrefix(window.__DSH_BASE_PATH__)
          if (explicitPrefix) return explicitPrefix + MOUNT_PATH + suffix
        }
      } catch (e) {
        /* ignore */
      }
      try {
        if (typeof document !== 'undefined') {
          if (typeof document.querySelector === 'function') {
            var baseEl = document.querySelector('base[href]')
            var href = baseEl && typeof baseEl.getAttribute === 'function' ? baseEl.getAttribute('href') : ''
            if (href) {
              var resolvedFromTag = new URL(
                'dsh-chat-delete' + suffix,
                new URL(href, typeof location !== 'undefined' && location.origin ? location.origin : 'http://localhost'),
              )
              return resolvedFromTag.pathname + resolvedFromTag.search
            }
          }
          if (document.baseURI) {
            var baseUrl = new URL(document.baseURI)
            var locPath = typeof location !== 'undefined' && location.pathname ? String(location.pathname) : '/'
            if (baseUrl.pathname && baseUrl.pathname !== '/' && baseUrl.pathname !== locPath) {
              var resolvedFromBase = new URL('dsh-chat-delete' + suffix, document.baseURI)
              return resolvedFromBase.pathname + resolvedFromBase.search
            }
          }
        }
      } catch (e) {
        /* fall back to root mount */
      }
      return MOUNT_PATH + suffix
    }

    function detectIsZh(ctx) {
      try {
        var localeSvc = getService(ctx, 'locale')
        var snap = localeSvc && typeof localeSvc.getSnapshot === 'function' ? localeSvc.getSnapshot() : null
        var lang = ''
        if (typeof snap === 'string') lang = snap
        else if (snap && typeof snap.locale === 'string') lang = snap.locale
        else if (snap && typeof snap.language === 'string') lang = snap.language
        else if (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) {
          lang = document.documentElement.lang
        } else if (typeof navigator !== 'undefined' && navigator.language) {
          lang = navigator.language
        }
        return !lang || /^zh/i.test(lang)
      } catch (e) {
        return true
      }
    }

    function getStrings(isZh) {
      if (isZh) {
        return {
          menuDelete: '删除会话',
          modalTitle: '永久删除会话',
          modalDesc: function (title) {
            return '确定要永久删除会话「' + title + '」吗？此操作会永久移除本地对话记录，无法撤销。'
          },
          close: '关闭',
          cancel: '取消',
          confirm: '永久删除',
          deleting: '正在删除会话…',
          checking: '正在检查会话状态…',
          descendantNote: function (n) {
            return '同时将级联删除关联的 ' + n + ' 个子 Agent / 侧边会话。'
          },
          activeWarning: '该会话当前仍有运行中的任务，确认后将自动停止并删除：',
          activityTurn: '正在生成对话回复',
          activitySubagent: function (n, names) {
            return n + ' 个运行中的子 Agent' + (names ? '：' + names : '')
          },
          activityJob: function (n, names) {
            return n + ' 个后台任务' + (names ? '：' + names : '')
          },
          activitySchedule: function (n, names) {
            return n + ' 个定时任务' + (names ? '：' + names : '')
          },
          activityOther: function (kind, n) {
            return '活跃项（' + kind + '）：' + n
          },
          deletedToast: function (title) {
            return '已永久删除会话「' + title + '」'
          },
          deleteFailed: '删除会话失败',
        }
      }
      return {
        menuDelete: 'Delete Session',
        modalTitle: 'Permanently Delete Session',
        modalDesc: function (title) {
          return 'Permanently delete "' + title + '"? Local conversation history will be removed and cannot be undone.'
        },
        close: 'Close',
        cancel: 'Cancel',
        confirm: 'Delete Permanently',
        deleting: 'Deleting session…',
        checking: 'Checking session status…',
        descendantNote: function (n) {
          return 'This will also remove ' + n + ' linked subagent / side conversation(s).'
        },
        activeWarning: 'This session has active work that will be stopped before deletion:',
        activityTurn: 'An active assistant turn is running',
        activitySubagent: function (n, names) {
          return n + ' running subagent(s)' + (names ? ': ' + names : '')
        },
        activityJob: function (n, names) {
          return n + ' background job(s)' + (names ? ': ' + names : '')
        },
        activitySchedule: function (n, names) {
          return n + ' active schedule(s)' + (names ? ': ' + names : '')
        },
        activityOther: function (kind, n) {
          return 'Active ' + kind + ' (' + n + ')'
        },
        deletedToast: function (title) {
          return 'Permanently deleted "' + title + '"'
        },
        deleteFailed: 'Failed to delete session',
      }
    }

    function formatActivityLine(entry, s) {
      var items = Array.isArray(entry.items) ? entry.items : []
      var n = items.length || 1
      var names = items
        .map(function (it) { return it && (it.label || it.id) ? String(it.label || it.id) : '' })
        .filter(Boolean)
        .join('、')
      switch (entry.kind) {
        case 'turn':
          return s.activityTurn
        case 'subagent':
          return s.activitySubagent(n, names)
        case 'job':
          return s.activityJob(n, names)
        case 'schedule':
          return s.activitySchedule(n, names)
        default:
          return s.activityOther(String(entry.kind || 'task'), n)
      }
    }

    function detectHostTheme() {
      try {
        if (typeof document === 'undefined') return ''
        var root = document.documentElement
        var dt = root.getAttribute('data-theme')
        if (dt === 'dark' || dt === 'light') return dt
        if (root.classList && root.classList.contains('dark')) return 'dark'
        if (root.classList && root.classList.contains('light')) return 'light'
      } catch (e) {
        /* ignore */
      }
      return ''
    }

    function readHostTokens() {
      var out = {}
      try {
        if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return out
        var cs = getComputedStyle(document.documentElement)
        for (var i = 0; i < HOST_TOKEN_KEYS.length; i++) {
          var k = HOST_TOKEN_KEYS[i]
          var v = cs.getPropertyValue(k)
          if (v && v.trim()) out[k] = v.trim()
        }
      } catch (e) {
        /* ignore */
      }
      return out
    }

    function createSimpleStore(initialValue) {
      var current = initialValue
      var listeners = new Set()
      return {
        getSnapshot: function () { return current },
        set: function (next) {
          current = next
          listeners.forEach(function (fn) {
            try { fn() } catch (e) { /* ignore */ }
          })
        },
        subscribe: function (fn) {
          listeners.add(fn)
          return function () { listeners.delete(fn) }
        },
      }
    }

    async function fetchJson(url, opts) {
      var res = await fetch(url, opts)
      var data = await res.json().catch(function () { return {} })
      if (!res.ok && !data.message) {
        throw new Error('HTTP ' + res.status)
      }
      return data
    }

    function resolveDisplayTitle(ctx, sessionId, fallbackTitle) {
      if (fallbackTitle && String(fallbackTitle).trim()) return String(fallbackTitle).trim()
      try {
        var sessions = getService(ctx, 'sessions')
        var snap = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function'
          ? sessions.list.getSnapshot()
          : null
        var items = snap && Array.isArray(snap.items) ? snap.items : []
        for (var i = 0; i < items.length; i++) {
          var it = items[i]
          if (it && (it.id === sessionId || it.sessionId === sessionId)) {
            if (it.title && String(it.title).trim()) return String(it.title).trim()
            if (it.projectionValues && typeof it.projectionValues.title === 'string' && it.projectionValues.title.trim()) {
              return it.projectionValues.title.trim()
            }
            if (it.projectionValues && it.projectionValues.title && typeof it.projectionValues.title.title === 'string') {
              return String(it.projectionValues.title.title).trim()
            }
          }
        }
      } catch (e) {
        /* ignore */
      }
      return sessionId
    }

    function getCurrentMainSessionId(ctx) {
      try {
        var uiSession = getService(ctx, 'uiSession')
        if (uiSession && uiSession.selection && typeof uiSession.selection.getSnapshot === 'function') {
          var sel = uiSession.selection.getSnapshot()
          if (sel && sel.sessionId) return sel.sessionId
        }
        if (uiSession && uiSession.adapter && uiSession.adapter.current && typeof uiSession.adapter.current.getSnapshot === 'function') {
          var bound = uiSession.adapter.current.getSnapshot()
          if (bound && bound.props && bound.props.sessionId) return bound.props.sessionId
        }
      } catch (e) {
        /* ignore */
      }
      try {
        var sessions = getService(ctx, 'sessions')
        if (sessions && sessions.list && typeof sessions.list.getSnapshot === 'function') {
          var listSnap = sessions.list.getSnapshot()
          if (listSnap && listSnap.selectedSessionId) return listSnap.selectedSessionId
        }
      } catch (e) {
        /* ignore */
      }
      return null
    }

    function findFallbackSessionId(ctx, deletedSet) {
      try {
        var archivedSet = new Set()
        var workspaces = getService(ctx, 'workspaces')
        if (workspaces && workspaces.list && typeof workspaces.list.getSnapshot === 'function') {
          var wsSnap = workspaces.list.getSnapshot()
          if (wsSnap && Array.isArray(wsSnap.archivedSessionIds)) {
            for (var a = 0; a < wsSnap.archivedSessionIds.length; a++) {
              archivedSet.add(wsSnap.archivedSessionIds[a])
            }
          }
        }
        var sessions = getService(ctx, 'sessions')
        var listSnap = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function'
          ? sessions.list.getSnapshot()
          : null
        var items = listSnap && Array.isArray(listSnap.items) ? listSnap.items : []
        for (var i = 0; i < items.length; i++) {
          var it = items[i]
          var id = it && (it.id || it.sessionId)
          if (!id || deletedSet.has(id) || archivedSet.has(id)) continue
          if (it.origin === 'subagent' || it.origin === 'side') continue
          return id
        }
      } catch (e) {
        /* ignore */
      }
      return null
    }

    function clearCurrentSelectionAfterDelete(ctx, deletedIds) {
      var list = Array.isArray(deletedIds) ? deletedIds : (deletedIds ? [deletedIds] : [])
      if (list.length === 0) return
      var deletedSet = new Set(list)
      var currentId = getCurrentMainSessionId(ctx)
      if (!currentId || !deletedSet.has(currentId)) return

      var cleared = false
      try {
        var uiSession = getService(ctx, 'uiSession')
        if (uiSession) {
          if (typeof uiSession.clearSelection === 'function') {
            uiSession.clearSelection()
            cleared = true
          } else if (typeof uiSession.setSelection === 'function') {
            uiSession.setSelection(null)
            cleared = true
          } else if (typeof uiSession.select === 'function') {
            uiSession.select(null)
            cleared = true
          }
        }
      } catch (e) {
        /* ignore */
      }

      if (!cleared) {
        try {
          var uiWorkspace = getService(ctx, 'uiWorkspace')
          var nextId = findFallbackSessionId(ctx, deletedSet)
          if (nextId && uiWorkspace && typeof uiWorkspace.openSession === 'function') {
            uiWorkspace.openSession(nextId)
            cleared = true
          }
        } catch (e) {
          /* ignore */
        }
      }

      if (!cleared) {
        try {
          var layout = getService(ctx, 'layout')
          if (layout && typeof layout.selectPanel === 'function') {
            layout.selectPanel(null)
          }
        } catch (e) {
          /* ignore */
        }
      }
    }

    function refreshSessionsQuietly(ctx) {
      try {
        var sessions = getService(ctx, 'sessions')
        if (sessions && typeof sessions.refresh === 'function') {
          Promise.resolve(sessions.refresh()).catch(function () {})
        }
      } catch (e) {
        /* ignore */
      }
    }

    function notifyUser(ctx, message, success) {
      try {
        var menus = getService(ctx, 'contextMenus')
        if (menus && typeof menus.notify === 'function') {
          menus.notify(message, Boolean(success))
        }
      } catch (e) {
        /* ignore */
      }
    }

    function createDeleteConfirmOverlay(ctx, requestStore, executeDelete) {
      return function SessionDeleteConfirmOverlay() {
        var reqState = react.useState(function () { return requestStore.getSnapshot() })
        var request = reqState[0]
        var setRequest = reqState[1]

        react.useEffect(function () {
          setRequest(requestStore.getSnapshot())
          return requestStore.subscribe(function () {
            setRequest(requestStore.getSnapshot())
          })
        }, [])

        if (!request) return null
        return h(SessionDeleteConfirmForm, {
          key: request.sessionId,
          ctx: ctx,
          request: request,
          onClose: function () { requestStore.set(null) },
          executeDelete: executeDelete,
        })
      }
    }

    function SessionDeleteConfirmForm(props) {
      var ctx = props.ctx
      var request = props.request
      var onClose = props.onClose
      var executeDelete = props.executeDelete

      var isZh = detectIsZh(ctx)
      var s = getStrings(isZh)

      var deletingState = react.useState(false)
      var deleting = deletingState[0]
      var setDeleting = deletingState[1]

      var errorState = react.useState(request.initialError || null)
      var error = errorState[0]
      var setError = errorState[1]

      var inspectState = react.useState(request.inspected || null)
      var inspected = inspectState[0]
      var setInspected = inspectState[1]

      var loadingInspectState = react.useState(!request.inspected)
      var loadingInspect = loadingInspectState[0]
      var setLoadingInspect = loadingInspectState[1]

      react.useEffect(function () {
        if (request.inspected) return
        var active = true
        setLoadingInspect(true)
        fetchJson(resolvePluginUrl('/api/inspect?sessionId=' + encodeURIComponent(request.sessionId)))
          .then(function (data) {
            if (!active) return
            setInspected(data)
            setLoadingInspect(false)
          })
          .catch(function () {
            if (!active) return
            setLoadingInspect(false)
          })
        return function () { active = false }
      }, [request.sessionId])

      react.useEffect(function () {
        if (typeof window === 'undefined') return
        var onKey = function (ev) {
          if (ev.key === 'Escape' && !deleting) onClose()
        }
        window.addEventListener('keydown', onKey)
        return function () { window.removeEventListener('keydown', onKey) }
      }, [deleting, onClose])

      var title = (inspected && inspected.title) || request.displayTitle || request.sessionId
      var blockedReason = inspected && inspected.canDelete === false ? (inspected.reasonMessage || s.deleteFailed) : null
      var confirmDisabled = deleting || Boolean(blockedReason)

      var handleClose = function () {
        if (deleting) return
        onClose()
      }

      var handleConfirm = function () {
        if (confirmDisabled) return
        setDeleting(true)
        setError(null)
        executeDelete(request.sessionId, title)
          .then(function () {
            setDeleting(false)
            onClose()
          })
          .catch(function (err) {
            setDeleting(false)
            setError(err && err.message ? err.message : String(err))
          })
      }

      var dangerBtnStyle = {
        color: 'var(--dsw-alias-state-error-primary, #d92d20)',
        borderColor: 'var(--dsw-alias-state-error-primary, #d92d20)',
      }

      var bodyChildren = []

      bodyChildren.push(
        h(
          'div',
          {
            key: 'sid',
            style: {
              fontSize: '12px',
              color: 'var(--dsw-alias-label-tertiary, #667085)',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              wordBreak: 'break-all',
              marginBottom: '8px',
            },
          },
          'Session ID: ' + request.sessionId,
        ),
      )

      if (loadingInspect) {
        bodyChildren.push(
          h(
            'div',
            {
              key: 'checking',
              style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary, #667085)', marginBottom: '6px' },
            },
            s.checking,
          ),
        )
      }

      if (inspected && inspected.descendantCount > 0) {
        bodyChildren.push(
          h(
            'div',
            {
              key: 'descendants',
              style: {
                fontSize: '12px',
                color: 'var(--dsw-alias-label-secondary, #475467)',
                background: 'var(--dsw-alias-bg-layer-1, rgba(128,128,128,0.08))',
                borderRadius: '8px',
                padding: '8px 10px',
                marginBottom: '8px',
              },
            },
            s.descendantNote(inspected.descendantCount),
          ),
        )
      }

      if (inspected && inspected.hasActivity && Array.isArray(inspected.activity) && inspected.activity.length > 0) {
        bodyChildren.push(
          h(
            'div',
            {
              key: 'activity',
              style: {
                fontSize: '12px',
                color: 'var(--dsw-alias-state-error-primary, #d92d20)',
                background: 'rgba(217, 45, 32, 0.08)',
                borderRadius: '8px',
                padding: '8px 10px',
                marginBottom: '8px',
              },
            },
            h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, s.activeWarning),
            h(
              'ul',
              { style: { margin: 0, paddingLeft: '18px' } },
              inspected.activity.map(function (entry, idx) {
                return h('li', { key: String(idx) }, formatActivityLine(entry, s))
              }),
            ),
          ),
        )
      }

      if (blockedReason) {
        bodyChildren.push(
          h(
            'div',
            {
              key: 'blocked',
              role: 'alert',
              style: {
                fontSize: '12px',
                color: 'var(--dsw-alias-state-error-primary, #d92d20)',
                marginTop: '6px',
              },
            },
            blockedReason,
          ),
        )
      }

      if (deleting) {
        bodyChildren.push(
          h(
            'div',
            {
              key: 'status',
              role: 'status',
              style: {
                fontSize: '12px',
                color: 'var(--dsw-alias-label-secondary, #475467)',
                marginTop: '8px',
              },
            },
            s.deleting,
          ),
        )
      }

      if (error) {
        bodyChildren.push(
          h(
            'div',
            {
              key: 'error',
              role: 'alert',
              style: {
                fontSize: '12px',
                color: 'var(--dsw-alias-state-error-primary, #d92d20)',
                marginTop: '8px',
              },
            },
            error,
          ),
        )
      }

      if (NativeModal && NativeButton) {
        var footer = h(
          react.Fragment,
          null,
          h(NativeButton, { variant: 'outline', disabled: deleting, onClick: handleClose }, s.cancel),
          h(
            NativeButton,
            {
              variant: 'outline',
              style: dangerBtnStyle,
              disabled: confirmDisabled,
              onClick: handleConfirm,
            },
            s.confirm,
          ),
        )
        return h(
          NativeModal,
          {
            open: true,
            onClose: handleClose,
            closeLabel: s.close,
            tone: 'warning',
            title: s.modalTitle,
            description: s.modalDesc(title),
            footer: footer,
          },
          bodyChildren,
        )
      }

      // Clean fallback dialog if host UI primitives are unavailable
      return h(
        'div',
        {
          role: 'dialog',
          'aria-modal': 'true',
          onClick: function (ev) { if (ev.target === ev.currentTarget) handleClose() },
          style: {
            position: 'fixed',
            inset: 0,
            background: 'rgba(16, 24, 40, 0.48)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 10000,
          },
        },
        h(
          'div',
          {
            style: {
              width: '100%',
              maxWidth: '440px',
              background: 'var(--dsw-alias-bg-base, #ffffff)',
              color: 'var(--dsw-alias-label-primary, #101828)',
              border: '1px solid var(--dsw-alias-border-l2, #e4e7ec)',
              borderRadius: '12px',
              padding: '18px 20px',
              boxShadow: '0 20px 44px rgba(0, 0, 0, 0.24)',
            },
          },
          h('div', { style: { fontSize: '15px', fontWeight: 600, marginBottom: '8px' } }, s.modalTitle),
          h(
            'div',
            { style: { fontSize: '13px', color: 'var(--dsw-alias-label-secondary, #475467)', marginBottom: '12px' } },
            s.modalDesc(title),
          ),
          bodyChildren,
          h(
            'div',
            { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' } },
            h(
              'button',
              {
                type: 'button',
                disabled: deleting,
                onClick: handleClose,
                style: {
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--dsw-alias-border-l3, #d0d5dd)',
                  background: 'transparent',
                  color: 'inherit',
                  cursor: deleting ? 'not-allowed' : 'pointer',
                },
              },
              s.cancel,
            ),
            h(
              'button',
              {
                type: 'button',
                disabled: confirmDisabled,
                onClick: handleConfirm,
                style: {
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--dsw-alias-state-error-primary, #d92d20)',
                  background: 'rgba(217, 45, 32, 0.1)',
                  color: 'var(--dsw-alias-state-error-primary, #d92d20)',
                  cursor: confirmDisabled ? 'not-allowed' : 'pointer',
                  opacity: confirmDisabled ? 0.5 : 1,
                },
              },
              s.confirm,
            ),
          ),
        ),
      )
    }

    function createEmbeddedSettingsPanel(ctx, settingsStore) {
      return function SessionDeleteSettingsPanel() {
        var loadedState = react.useState(false)
        var loaded = loadedState[0]
        var setLoaded = loadedState[1]
        var timedOutState = react.useState(false)
        var timedOut = timedOutState[0]
        var setTimedOut = timedOutState[1]
        var reloadKeyState = react.useState(0)
        var reloadKey = reloadKeyState[0]
        var setReloadKey = reloadKeyState[1]
        var iframeRef = typeof react.useRef === 'function' ? react.useRef(null) : { current: null }

        var theme = detectHostTheme()
        var query = '/?embedded=1' + (theme ? '&theme=' + theme : '') + (reloadKey > 0 ? '&r=' + reloadKey : '')
        var src = resolvePluginUrl(query)

        var sendTheme = function () {
          try {
            if (iframeRef.current && iframeRef.current.contentWindow) {
              iframeRef.current.contentWindow.postMessage(
                {
                  type: 'dsh-chat-delete:theme',
                  theme: detectHostTheme(),
                  tokens: readHostTokens(),
                },
                typeof location !== 'undefined' ? location.origin : '*',
              )
            }
          } catch (e) {
            /* ignore */
          }
        }

        if (typeof react.useEffect === 'function') {
          react.useEffect(function () {
            if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return
            var observer = new MutationObserver(sendTheme)
            observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })
            return function () {
              try { observer.disconnect() } catch (e) { /* ignore */ }
            }
          }, [])

          react.useEffect(function () {
            if (typeof window === 'undefined') return
            var onMsg = function (ev) {
              if (!ev || typeof location === 'undefined' || ev.origin !== location.origin) return
              if (!ev.data || typeof ev.data !== 'object') return
              if (ev.data.type === 'dsh-chat-delete:deleted') {
                var ids = Array.isArray(ev.data.deletedIds) ? ev.data.deletedIds : []
                clearCurrentSelectionAfterDelete(ctx, ids)
                refreshSessionsQuietly(ctx)
              } else if (ev.data.type === 'dsh-chat-delete:settings' && ev.data.settings) {
                settingsStore.set(ev.data.settings)
              }
            }
            window.addEventListener('message', onMsg)
            return function () { window.removeEventListener('message', onMsg) }
          }, [])

          react.useEffect(function () {
            if (loaded) return
            if (typeof setTimeout !== 'function') return
            var timer = setTimeout(function () { setTimedOut(true) }, 4000)
            return function () {
              try { clearTimeout(timer) } catch (e) { /* ignore */ }
            }
          }, [loaded, reloadKey])
        }

        var containerStyle = {
          position: 'relative',
          width: '100%',
          height: 'calc(100vh - 140px)',
          minHeight: '540px',
          overflow: 'hidden',
          border: 'none',
          background: 'transparent',
          boxSizing: 'border-box',
        }

        var iframeStyle = {
          width: '100%',
          height: '100%',
          border: 'none',
          display: 'block',
          background: 'transparent',
          opacity: loaded ? 1 : 0,
          transition: 'opacity 140ms ease',
        }

        var loadingStyle = {
          position: 'absolute',
          inset: 0,
          display: loaded ? 'none' : 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '10px',
          fontSize: '13px',
          color: 'var(--dsw-alias-label-tertiary, #717680)',
          pointerEvents: timedOut ? 'auto' : 'none',
        }

        var linkStyle = {
          color: 'var(--dsw-alias-state-business-primary, #2563eb)',
          textDecoration: 'underline',
          cursor: 'pointer',
          background: 'transparent',
          border: 'none',
          fontSize: '13px',
          padding: '2px 6px',
        }

        var fallbackNode = timedOut
          ? h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
              h(
                'button',
                {
                  type: 'button',
                  style: linkStyle,
                  onClick: function () {
                    setTimedOut(false)
                    setLoaded(false)
                    setReloadKey(function (k) { return k + 1 })
                  },
                },
                '重试',
              ),
              h('a', { href: src, target: '_blank', rel: 'noopener noreferrer', style: linkStyle }, '在新标签页打开'),
            )
          : null

        return h(
          'div',
          { style: containerStyle },
          h('div', { style: loadingStyle }, h('span', null, timedOut ? '管理面板加载较慢，可尝试：' : '正在加载会话删除管理面板…'), fallbackNode),
          h('iframe', {
            key: String(reloadKey),
            ref: iframeRef,
            src: src,
            title: 'dsh-chat-delete 会话删除管理',
            style: iframeStyle,
            onLoad: function () {
              setTimedOut(false)
              setLoaded(true)
              sendTheme()
            },
          }),
        )
      }
    }

    var name = PLUGIN_ID
    var inject = []

    function apply(ctx) {
      if (!ctx) return

      var requestStore = createSimpleStore(null)
      var settingsStore = createSimpleStore({
        confirmBeforeDelete: true,
        showInHeaderMenu: true,
        allowDeletingActive: true,
      })

      // Hydrate settings from host backend
      fetchJson(resolvePluginUrl('/api/settings'))
        .then(function (res) {
          if (res && res.settings) settingsStore.set(res.settings)
        })
        .catch(function () {})

      async function executeDelete(sessionId, displayTitle) {
        var title = displayTitle || resolveDisplayTitle(ctx, sessionId)
        var res = await fetchJson(resolvePluginUrl('/api/delete'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionId }),
        })
        if (!res || !res.ok) {
          throw new Error((res && res.message) || getStrings(detectIsZh(ctx)).deleteFailed)
        }
        var deletedIds = Array.isArray(res.deletedIds) && res.deletedIds.length > 0 ? res.deletedIds : [sessionId]
        clearCurrentSelectionAfterDelete(ctx, deletedIds)
        refreshSessionsQuietly(ctx)
        notifyUser(ctx, getStrings(detectIsZh(ctx)).deletedToast(title), true)
        return res
      }

      function requestDelete(sessionId, displayTitle) {
        var title = resolveDisplayTitle(ctx, sessionId, displayTitle)
        var settings = settingsStore.getSnapshot()
        if (settings && settings.confirmBeforeDelete === false) {
          fetchJson(resolvePluginUrl('/api/inspect?sessionId=' + encodeURIComponent(sessionId)))
            .then(function (inspected) {
              if (!inspected || inspected.canDelete === false || inspected.hasActivity) {
                requestStore.set({ sessionId: sessionId, displayTitle: title, inspected: inspected })
                return
              }
              return executeDelete(sessionId, inspected.title || title)
            })
            .catch(function (err) {
              var msg = err && err.message ? err.message : getStrings(detectIsZh(ctx)).deleteFailed
              notifyUser(ctx, msg, false)
            })
          return
        }
        requestStore.set({ sessionId: sessionId, displayTitle: title })
      }

      // 1. Register native "删除会话" action in sidebar session menu & conversation header menu
      try {
        ctx.inject(['contextMenus'], function (menuCtx) {
          var localeSvc = getService(menuCtx, 'locale')
          var menuDisposers = []

          try {
            var offSession = menuCtx.contextMenus.register({
              id: 'dsh-chat-delete.delete',
              target: 'session',
              order: 700,
              observe: function () {
                var list = []
                if (localeSvc) list.push(localeSvc)
                return list
              },
              resolve: function (target) {
                if (!target || !target.sessionId) return []
                var s = getStrings(detectIsZh(menuCtx))
                return [
                  {
                    id: 'delete',
                    label: s.menuDelete,
                    icon: { key: 'workspace.delete' },
                    danger: true,
                    afterContent: true,
                    run: function () {
                      requestDelete(target.sessionId, target.displayTitle)
                    },
                  },
                ]
              },
            })
            if (typeof offSession === 'function') menuDisposers.push(offSession)
          } catch (e) {
            /* ignore */
          }

          try {
            var offHeader = menuCtx.contextMenus.register({
              id: 'dsh-chat-delete.headerDelete',
              target: 'sessionHeader',
              order: 700,
              observe: function () {
                var list = [settingsStore]
                if (localeSvc) list.push(localeSvc)
                return list
              },
              resolve: function (target) {
                if (!target || !target.sessionId) return []
                var settings = settingsStore.getSnapshot()
                if (settings && settings.showInHeaderMenu === false) return []
                var s = getStrings(detectIsZh(menuCtx))
                return [
                  {
                    id: 'delete',
                    label: s.menuDelete,
                    icon: { key: 'workspace.delete' },
                    danger: true,
                    separatorBefore: true,
                    run: function () {
                      requestDelete(target.sessionId, target.displayTitle)
                    },
                  },
                ]
              },
            })
            if (typeof offHeader === 'function') menuDisposers.push(offHeader)
          } catch (e) {
            /* ignore */
          }

          if (typeof menuCtx.effect === 'function') {
            menuCtx.effect(function () {
              return function () {
                for (var i = menuDisposers.length - 1; i >= 0; i--) {
                  try { menuDisposers[i]() } catch (e) { /* ignore */ }
                }
              }
            })
          }
        })
      } catch (e) {
        /* ignore */
      }

      // 2. Register confirmation modal in `shell.overlay` and embedded Settings panel
      try {
        ctx.inject(['slots'], function (slotCtx) {
          var slotDisposers = []
          var hasBundleConfig = false
          var ConfirmOverlay = createDeleteConfirmOverlay(slotCtx, requestStore, executeDelete)
          var SettingsPanel = createEmbeddedSettingsPanel(slotCtx, settingsStore)

          try {
            var offOverlay = slotCtx.slots.inject('shell.overlay', function () {
              return slotCtx.slots.register(
                { name: 'shell.overlay', id: 'dsh-chat-delete.confirm' },
                ConfirmOverlay,
              )
            })
            if (typeof offOverlay === 'function') slotDisposers.push(offOverlay)
          } catch (e) {
            /* ignore */
          }

          try {
            var offBundleConfig = slotCtx.slots.inject('plugins.bundle.config', function () {
              hasBundleConfig = true
              return slotCtx.slots.register(
                { name: 'plugins.bundle.config', key: PLUGIN_ID },
                function (ownerProps) {
                  if (ownerProps && ownerProps.view === 'summary') return null
                  return h(SettingsPanel, { fullPage: false })
                },
              )
            })
            if (typeof offBundleConfig === 'function') slotDisposers.push(offBundleConfig)
          } catch (e) {
            /* ignore */
          }

          try {
            var offPluginItem = slotCtx.slots.inject('settings.plugin.item', function () {
              if (hasBundleConfig) return function () {}
              return slotCtx.slots.register(
                { name: 'settings.plugin.item', key: PLUGIN_ID },
                function () {
                  return h(SettingsPanel, { fullPage: false })
                },
              )
            })
            if (typeof offPluginItem === 'function') slotDisposers.push(offPluginItem)
          } catch (e) {
            /* ignore */
          }

          if (typeof slotCtx.effect === 'function') {
            slotCtx.effect(function () {
              return function () {
                for (var i = slotDisposers.length - 1; i >= 0; i--) {
                  try { slotDisposers[i]() } catch (e) { /* ignore */ }
                }
              }
            })
          }
        })
      } catch (e) {
        /* ignore */
      }
    }

    exports.name = name
    exports.inject = inject
    exports.apply = apply
    exports.default = { name: name, inject: inject, apply: apply }
    return module.exports
  },
})

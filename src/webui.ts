import type { IncomingMessage, ServerResponse } from 'node:http'
import type { SessionDeleteApi, SessionDeleteSettings } from './types.js'

const MAX_BODY_BYTES = 1024 * 1024
const PLUGIN_MOUNT_SEGMENT = '/dsh-chat-delete'

class HttpBodyError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'HttpBodyError'
  }
}

export function normalizePluginRoutePath(rawPathname: string): string {
  const idx = rawPathname.indexOf(PLUGIN_MOUNT_SEGMENT)
  let sub = idx >= 0 ? rawPathname.slice(idx + PLUGIN_MOUNT_SEGMENT.length) : rawPathname
  if (!sub || sub === '/') return '/'
  if (!sub.startsWith('/')) sub = `/${sub}`
  while (sub.length > 1 && sub.endsWith('/')) sub = sub.slice(0, -1)
  return sub || '/'
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(payload)
}

function sendHtml(res: ServerResponse, html: string): void {
  res.statusCode = 200
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(html)
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const declaredLen = Number(req.headers['content-length'] ?? 0)
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
    try {
      req.pause()
    } catch {
      // ignore
    }
    throw new HttpBodyError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large')
  }
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) {
      try {
        req.pause()
      } catch {
        // ignore
      }
      throw new HttpBodyError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large')
    }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new HttpBodyError(400, 'INVALID_JSON', 'Malformed JSON request body')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpBodyError(400, 'INVALID_BODY', 'Expected JSON object body')
  }
  return parsed as Record<string, unknown>
}

export function renderSettingsDashboardHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>dsh-chat-delete 会话删除管理</title>
  <style>
    :root {
      --bg-base: var(--dsw-alias-bg-base, #ffffff);
      --bg-layer-1: var(--dsw-alias-bg-layer-1, #f7f8fa);
      --bg-layer-2: var(--dsw-alias-bg-layer-2, #eef0f4);
      --border-l2: var(--dsw-alias-border-l2, #e4e7ec);
      --border-l3: var(--dsw-alias-border-l3, #d0d5dd);
      --text-primary: var(--dsw-alias-label-primary, #101828);
      --text-secondary: var(--dsw-alias-label-secondary, #475467);
      --text-tertiary: var(--dsw-alias-label-tertiary, #667085);
      --hover-bg: var(--dsw-alias-interactive-bg-hover, #f2f4f7);
      --brand: var(--dsw-alias-state-business-primary, #2563eb);
      --danger: var(--dsw-alias-state-error-primary, #d92d20);
      --danger-soft: rgba(217, 45, 32, 0.08);
      --ok: #15803d;
      --ok-soft: rgba(21, 128, 61, 0.08);
      --radius: 10px;
    }
    html[data-theme="dark"] {
      --bg-base: var(--dsw-alias-bg-base, #111318);
      --bg-layer-1: var(--dsw-alias-bg-layer-1, #181b22);
      --bg-layer-2: var(--dsw-alias-bg-layer-2, #222630);
      --border-l2: var(--dsw-alias-border-l2, #2b303c);
      --border-l3: var(--dsw-alias-border-l3, #383e4d);
      --text-primary: var(--dsw-alias-label-primary, #f2f4f7);
      --text-secondary: var(--dsw-alias-label-secondary, #c2c7d0);
      --text-tertiary: var(--dsw-alias-label-tertiary, #8f96a3);
      --hover-bg: var(--dsw-alias-interactive-bg-hover, #232833);
      --brand: var(--dsw-alias-state-business-primary, #60a5fa);
      --danger: var(--dsw-alias-state-error-primary, #f97066);
      --danger-soft: rgba(249, 112, 102, 0.14);
      --ok: #4ade80;
      --ok-soft: rgba(74, 222, 128, 0.12);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 18px 20px 28px;
      background: var(--bg-base);
      color: var(--text-primary);
      font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 16px;
    }
    .title-group { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .title { font-size: 16px; font-weight: 600; margin: 0; }
    .badge {
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid var(--border-l2);
      background: var(--bg-layer-1);
      color: var(--text-secondary);
    }
    .badge.ok { color: var(--ok); background: var(--ok-soft); border-color: transparent; }
    .badge.err { color: var(--danger); background: var(--danger-soft); border-color: transparent; }
    .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    button {
      font: inherit;
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid var(--border-l3);
      background: var(--bg-base);
      color: var(--text-primary);
      cursor: pointer;
      transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
    }
    button:hover:not(:disabled) { background: var(--hover-bg); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    button.danger {
      color: var(--danger);
      border-color: rgba(217, 45, 32, 0.35);
      background: var(--danger-soft);
    }
    button.danger:hover:not(:disabled) {
      border-color: var(--danger);
      background: rgba(217, 45, 32, 0.16);
    }
    button.primary {
      background: var(--brand);
      border-color: var(--brand);
      color: #fff;
    }
    .cards {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
      gap: 10px;
      margin-bottom: 16px;
    }
    .card {
      background: var(--bg-layer-1);
      border: 1px solid var(--border-l2);
      border-radius: var(--radius);
      padding: 12px 14px;
    }
    .card-label { font-size: 12px; color: var(--text-tertiary); margin-bottom: 4px; }
    .card-val { font-size: 20px; font-weight: 600; }
    .section {
      background: var(--bg-layer-1);
      border: 1px solid var(--border-l2);
      border-radius: var(--radius);
      padding: 14px 16px;
      margin-bottom: 16px;
    }
    .section-title {
      font-size: 14px;
      font-weight: 600;
      margin: 0 0 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .setting-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 8px 0;
      border-top: 1px solid var(--border-l2);
    }
    .setting-row:first-of-type { border-top: none; padding-top: 2px; }
    .setting-desc { font-size: 12px; color: var(--text-tertiary); margin-top: 2px; }
    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 10px;
    }
    .tabs { display: inline-flex; background: var(--bg-layer-2); padding: 2px; border-radius: 8px; gap: 2px; }
    .tab {
      border: none;
      background: transparent;
      padding: 5px 10px;
      font-size: 12px;
      border-radius: 6px;
      color: var(--text-secondary);
    }
    .tab.active { background: var(--bg-base); color: var(--text-primary); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,0.06); }
    input[type="search"] {
      font: inherit;
      padding: 6px 10px;
      border-radius: 8px;
      border: 1px solid var(--border-l3);
      background: var(--bg-base);
      color: var(--text-primary);
      min-width: 210px;
    }
    .list {
      border: 1px solid var(--border-l2);
      border-radius: 8px;
      background: var(--bg-base);
      overflow: hidden;
    }
    .list-head, .row {
      display: grid;
      grid-template-columns: 30px minmax(180px, 1fr) 110px 128px 72px;
      align-items: center;
      gap: 10px;
      padding: 8px 12px;
    }
    .list-head {
      background: var(--bg-layer-2);
      font-size: 12px;
      color: var(--text-tertiary);
      font-weight: 600;
    }
    .row {
      border-top: 1px solid var(--border-l2);
    }
    .row:hover { background: var(--hover-bg); }
    .row-title {
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .row-sub {
      font-size: 11px;
      color: var(--text-tertiary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .tags { display: flex; gap: 4px; flex-wrap: wrap; }
    .tag {
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--bg-layer-2);
      color: var(--text-secondary);
    }
    .tag.archived { color: var(--text-tertiary); }
    .tag.running { color: var(--danger); background: var(--danger-soft); }
    .tag.pinned { color: var(--brand); }
    .time { font-size: 12px; color: var(--text-tertiary); white-space: nowrap; }
    .empty { padding: 26px 14px; text-align: center; color: var(--text-tertiary); }
    .notice {
      margin-bottom: 12px;
      padding: 9px 12px;
      border-radius: 8px;
      font-size: 12px;
      display: none;
    }
    .notice.show { display: block; }
    .notice.ok { background: var(--ok-soft); color: var(--ok); }
    .notice.err { background: var(--danger-soft); color: var(--danger); }
    .confirm-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(16, 24, 40, 0.48);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      z-index: 999;
    }
    .confirm-backdrop.open { display: flex; }
    .confirm-box {
      width: 100%;
      max-width: 440px;
      background: var(--bg-base);
      border: 1px solid var(--border-l2);
      border-radius: 12px;
      padding: 18px 20px;
      box-shadow: 0 20px 44px rgba(0, 0, 0, 0.24);
    }
    .confirm-title { font-size: 15px; font-weight: 600; margin: 0 0 8px; }
    .confirm-desc { color: var(--text-secondary); margin: 0 0 16px; white-space: pre-line; }
    .confirm-footer { display: flex; justify-content: flex-end; gap: 8px; }
  </style>
</head>
<body>
  <div class="header">
    <div class="title-group">
      <h1 class="title">dsh-chat-delete</h1>
      <span id="cap-badge" class="badge">检测中…</span>
    </div>
    <div class="actions">
      <button id="btn-refresh" type="button">刷新列表</button>
      <button id="btn-clean-archived" type="button" class="danger" disabled>清空全部已归档 (0)</button>
    </div>
  </div>

  <div id="notice" class="notice"></div>

  <div class="cards">
    <div class="card"><div class="card-label">全部会话</div><div id="cnt-total" class="card-val">-</div></div>
    <div class="card"><div class="card-label">活跃列表中</div><div id="cnt-active" class="card-val">-</div></div>
    <div class="card"><div class="card-label">已归档会话</div><div id="cnt-archived" class="card-val">-</div></div>
    <div class="card"><div class="card-label">内存中活跃</div><div id="cnt-live" class="card-val">-</div></div>
  </div>

  <div class="section">
    <div class="section-title">交互设置</div>
    <label class="setting-row">
      <div>
        <div>删除前弹出确认框</div>
        <div class="setting-desc">强烈建议保持开启。即使关闭，删除正在运行任务的会话时仍会弹窗确认。</div>
      </div>
      <input id="opt-confirm" type="checkbox" checked />
    </label>
    <label class="setting-row">
      <div>
        <div>在会话顶部菜单也显示「删除会话」</div>
        <div class="setting-desc">除左侧边栏会话列表的「…」和右键菜单外，也在当前对话标题栏菜单中添加删除项。</div>
      </div>
      <input id="opt-header" type="checkbox" checked />
    </label>
    <label class="setting-row">
      <div>
        <div>允许停止并删除正在运行的会话</div>
        <div class="setting-desc">开启后会自动取消运行中的回复/子 Agent/任务并释放写锁后再永久删除。</div>
      </div>
      <input id="opt-active" type="checkbox" checked />
    </label>
  </div>

  <div class="section">
    <div class="section-title">
      <span>批量会话清理</span>
      <div class="actions">
        <button id="btn-delete-selected" type="button" class="danger" disabled>删除选中 (0)</button>
      </div>
    </div>
    <div class="toolbar">
      <div class="tabs">
        <button type="button" class="tab active" data-filter="archived">已归档</button>
        <button type="button" class="tab" data-filter="active">未归档</button>
        <button type="button" class="tab" data-filter="all">全部</button>
      </div>
      <input id="search-input" type="search" placeholder="搜索会话标题或 Session ID…" />
    </div>
    <div class="list">
      <div class="list-head">
        <input id="chk-all" type="checkbox" aria-label="全选当前筛选结果" />
        <div>会话</div>
        <div>状态</div>
        <div>最近活动</div>
        <div>操作</div>
      </div>
      <div id="rows"><div class="empty">正在加载会话列表…</div></div>
    </div>
  </div>

  <div id="confirm-backdrop" class="confirm-backdrop" role="dialog" aria-modal="true">
    <div class="confirm-box">
      <h2 id="confirm-title" class="confirm-title">永久删除会话</h2>
      <p id="confirm-desc" class="confirm-desc"></p>
      <div class="confirm-footer">
        <button id="confirm-cancel" type="button">取消</button>
        <button id="confirm-ok" type="button" class="danger">永久删除</button>
      </div>
    </div>
  </div>

  <script>
    (function () {
      var ALLOWED_HOST_TOKENS = new Set([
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
        '--dsw-alias-state-error-primary'
      ]);

      function isSafeCssTokenValue(raw) {
        if (typeof raw !== 'string') return false;
        var v = raw.trim();
        if (!v || v.length > 120) return false;
        if (/[;{}<>\\r\\n]/.test(v)) return false;
        if (/(?:url\\s*\\(|expression\\s*\\(|javascript:|@import)/i.test(v)) return false;
        return true;
      }

      var params = new URLSearchParams(location.search);
      if (params.get('theme') === 'dark') {
        document.documentElement.setAttribute('data-theme', 'dark');
      }
      window.addEventListener('message', function (ev) {
        if (!ev || ev.origin !== location.origin) return;
        if (!ev.data || ev.data.type !== 'dsh-chat-delete:theme') return;
        if (ev.data.theme === 'dark' || ev.data.theme === 'light') {
          document.documentElement.setAttribute('data-theme', ev.data.theme);
        }
        if (ev.data.tokens && typeof ev.data.tokens === 'object') {
          for (var k in ev.data.tokens) {
            if (!Object.prototype.hasOwnProperty.call(ev.data.tokens, k)) continue;
            if (!ALLOWED_HOST_TOKENS.has(k)) continue;
            var val = ev.data.tokens[k];
            if (!isSafeCssTokenValue(val)) continue;
            document.documentElement.style.setProperty(k, val.trim());
          }
        }
      });

      var state = {
        canDelete: false,
        filter: 'archived',
        search: '',
        sessions: [],
        selected: new Set(),
        busy: false,
        pendingConfirm: null
      };

      var els = {
        capBadge: document.getElementById('cap-badge'),
        notice: document.getElementById('notice'),
        cntTotal: document.getElementById('cnt-total'),
        cntActive: document.getElementById('cnt-active'),
        cntArchived: document.getElementById('cnt-archived'),
        cntLive: document.getElementById('cnt-live'),
        optConfirm: document.getElementById('opt-confirm'),
        optHeader: document.getElementById('opt-header'),
        optActive: document.getElementById('opt-active'),
        btnRefresh: document.getElementById('btn-refresh'),
        btnCleanArchived: document.getElementById('btn-clean-archived'),
        btnDeleteSelected: document.getElementById('btn-delete-selected'),
        searchInput: document.getElementById('search-input'),
        chkAll: document.getElementById('chk-all'),
        rows: document.getElementById('rows'),
        confirmBackdrop: document.getElementById('confirm-backdrop'),
        confirmTitle: document.getElementById('confirm-title'),
        confirmDesc: document.getElementById('confirm-desc'),
        confirmCancel: document.getElementById('confirm-cancel'),
        confirmOk: document.getElementById('confirm-ok')
      };

      function showNotice(text, isOk) {
        els.notice.textContent = text;
        els.notice.className = 'notice show ' + (isOk ? 'ok' : 'err');
      }

      function notifyParentChanged(deletedIds) {
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({
              type: 'dsh-chat-delete:deleted',
              deletedIds: deletedIds || []
            }, location.origin);
          }
        } catch (e) {}
      }

      function notifyParentSettings(settings) {
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({
              type: 'dsh-chat-delete:settings',
              settings: settings
            }, location.origin);
          }
        } catch (e) {}
      }

      function formatTime(ms) {
        if (!ms) return '-';
        try {
          var d = new Date(ms);
          var pad = function (n) { return String(n).padStart(2, '0'); };
          return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
        } catch (e) {
          return '-';
        }
      }

      function filteredSessions() {
        var q = state.search.trim().toLowerCase();
        return state.sessions.filter(function (s) {
          if (state.filter === 'archived' && !s.archived) return false;
          if (state.filter === 'active' && s.archived) return false;
          if (q) {
            var hay = (s.title + ' ' + s.sessionId + ' ' + (s.workspaceTitle || '')).toLowerCase();
            if (hay.indexOf(q) === -1) return false;
          }
          return true;
        });
      }

      function renderRows() {
        var list = filteredSessions();
        var visibleIds = new Set(list.map(function (s) { return s.sessionId; }));
        var selectedVisible = 0;
        list.forEach(function (s) { if (state.selected.has(s.sessionId)) selectedVisible++; });
        els.chkAll.checked = list.length > 0 && selectedVisible === list.length;
        els.chkAll.indeterminate = selectedVisible > 0 && selectedVisible < list.length;
        els.btnDeleteSelected.textContent = '删除选中 (' + state.selected.size + ')';
        els.btnDeleteSelected.disabled = state.busy || !state.canDelete || state.selected.size === 0;

        els.rows.innerHTML = '';
        if (list.length === 0) {
          var empty = document.createElement('div');
          empty.className = 'empty';
          empty.textContent = state.filter === 'archived' ? '没有已归档的会话' : '没有符合条件的会话';
          els.rows.appendChild(empty);
          return;
        }

        list.forEach(function (s) {
          var row = document.createElement('div');
          row.className = 'row';

          var chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.checked = state.selected.has(s.sessionId);
          chk.disabled = state.busy || !state.canDelete;
          chk.addEventListener('change', function () {
            if (chk.checked) state.selected.add(s.sessionId);
            else state.selected.delete(s.sessionId);
            renderRows();
          });

          var info = document.createElement('div');
          info.style.minWidth = '0';
          var displayTitle = (s.title && s.title !== s.sessionId) ? s.title : '未命名会话';
          var titleEl = document.createElement('div');
          titleEl.className = 'row-title';
          titleEl.title = displayTitle;
          titleEl.textContent = displayTitle;
          var subEl = document.createElement('div');
          subEl.className = 'row-sub';
          subEl.title = s.sessionId;
          subEl.textContent = s.sessionId + (s.descendantCount > 0 ? (' · +' + s.descendantCount + ' 子会话') : '');
          info.appendChild(titleEl);
          info.appendChild(subEl);

          var tags = document.createElement('div');
          tags.className = 'tags';
          if (s.archived) {
            var t1 = document.createElement('span'); t1.className = 'tag archived'; t1.textContent = '已归档'; tags.appendChild(t1);
          }
          if (s.pinned) {
            var t2 = document.createElement('span'); t2.className = 'tag pinned'; t2.textContent = '已置顶'; tags.appendChild(t2);
          }
          if (s.running) {
            var t3 = document.createElement('span'); t3.className = 'tag running'; t3.textContent = '运行中'; tags.appendChild(t3);
          } else if (s.live) {
            var t4 = document.createElement('span'); t4.className = 'tag'; t4.textContent = '已打开'; tags.appendChild(t4);
          }

          var timeEl = document.createElement('div');
          timeEl.className = 'time';
          timeEl.textContent = formatTime(s.updatedAt || s.createdAt);

          var opEl = document.createElement('div');
          var delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'danger';
          delBtn.textContent = '删除';
          delBtn.style.padding = '4px 10px';
          delBtn.disabled = state.busy || !state.canDelete;
          delBtn.addEventListener('click', function () {
            askConfirm(
              '永久删除会话',
              '确定要永久删除「' + (s.title || s.sessionId) + '」吗？\\n\\n此操作会永久移除本地对话记录' +
                (s.descendantCount > 0 ? ('及其 ' + s.descendantCount + ' 个子会话') : '') +
                '，无法撤销。',
              function () { return performSingleDelete(s.sessionId, s.title); }
            );
          });
          opEl.appendChild(delBtn);

          row.appendChild(chk);
          row.appendChild(info);
          row.appendChild(tags);
          row.appendChild(timeEl);
          row.appendChild(opEl);
          els.rows.appendChild(row);
        });
      }

      function askConfirm(title, desc, onConfirm) {
        state.pendingConfirm = onConfirm;
        els.confirmTitle.textContent = title;
        els.confirmDesc.textContent = desc;
        els.confirmOk.disabled = false;
        els.confirmOk.textContent = '永久删除';
        els.confirmCancel.disabled = false;
        els.confirmBackdrop.classList.add('open');
      }

      function closeConfirm() {
        if (state.busy) return;
        state.pendingConfirm = null;
        els.confirmBackdrop.classList.remove('open');
      }

      async function api(path, opts) {
        var res = await fetch(path, opts);
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok && !data.message) {
          throw new Error('HTTP ' + res.status);
        }
        return data;
      }

      async function loadAll() {
        try {
          var results = await Promise.all([api('./api/status'), api('./api/sessions')]);
          var status = results[0];
          var listRes = results[1];
          state.canDelete = Boolean(status.canDelete);
          els.capBadge.textContent = state.canDelete
            ? ('存储后端 ' + status.persistenceKind + ' · 支持永久删除')
            : ('存储后端 ' + status.persistenceKind + ' · 不支持删除');
          els.capBadge.className = 'badge ' + (state.canDelete ? 'ok' : 'err');
          els.cntTotal.textContent = String(status.counts ? status.counts.total : 0);
          els.cntActive.textContent = String(status.counts ? status.counts.active : 0);
          els.cntArchived.textContent = String(status.counts ? status.counts.archived : 0);
          els.cntLive.textContent = String(status.counts ? status.counts.live : 0);
          var archivedCount = status.counts ? status.counts.archived : 0;
          els.btnCleanArchived.textContent = '清空全部已归档 (' + archivedCount + ')';
          els.btnCleanArchived.disabled = state.busy || !state.canDelete || archivedCount === 0;

          if (status.settings) {
            els.optConfirm.checked = Boolean(status.settings.confirmBeforeDelete);
            els.optHeader.checked = Boolean(status.settings.showInHeaderMenu);
            els.optActive.checked = Boolean(status.settings.allowDeletingActive);
          }

          state.sessions = Array.isArray(listRes.items) ? listRes.items : [];
          var existing = new Set(state.sessions.map(function (s) { return s.sessionId; }));
          state.selected.forEach(function (id) { if (!existing.has(id)) state.selected.delete(id); });
          renderRows();
        } catch (err) {
          showNotice('加载失败：' + (err && err.message ? err.message : String(err)), false);
        }
      }

      async function saveSettings() {
        try {
          var body = {
            confirmBeforeDelete: els.optConfirm.checked,
            showInHeaderMenu: els.optHeader.checked,
            allowDeletingActive: els.optActive.checked
          };
          var res = await api('./api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          });
          if (res.settings) notifyParentSettings(res.settings);
          showNotice('设置已保存', true);
        } catch (err) {
          showNotice('保存设置失败：' + (err && err.message ? err.message : String(err)), false);
        }
      }

      async function performSingleDelete(sessionId, title) {
        var res = await api('./api/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionId })
        });
        if (!res.ok) {
          throw new Error(res.message || '删除失败');
        }
        state.selected.delete(sessionId);
        notifyParentChanged(res.deletedIds);
        showNotice('已永久删除「' + (title || sessionId) + '」（共清理 ' + res.count + ' 个记录）', true);
        await loadAll();
      }

      function summarizeFailures(results) {
        if (!Array.isArray(results)) return '';
        var reasons = [];
        for (var i = 0; i < results.length; i++) {
          var item = results[i];
          if (!item || item.ok || !item.message) continue;
          var msg = String(item.message).trim();
          if (msg && reasons.indexOf(msg) === -1) {
            reasons.push(msg);
            if (reasons.length >= 2) break;
          }
        }
        return reasons.length > 0 ? ('：' + reasons.join('；')) : '';
      }

      async function performBatchDelete(sessionIds) {
        var res = await api('./api/delete-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionIds: sessionIds })
        });
        (res.deletedIds || []).forEach(function (id) { state.selected.delete(id); });
        notifyParentChanged(res.deletedIds || []);
        if (res.failedCount > 0) {
          showNotice('已删除 ' + res.succeededCount + ' 个会话，失败 ' + res.failedCount + ' 个' + summarizeFailures(res.results), false);
        } else {
          showNotice('已永久删除 ' + res.succeededCount + ' 个会话（共清理 ' + (res.deletedIds || []).length + ' 个记录）', true);
        }
        await loadAll();
      }

      async function performCleanArchived() {
        var res = await api('./api/delete-archived', { method: 'POST' });
        state.selected.clear();
        notifyParentChanged(res.deletedIds || []);
        if (res.failedCount > 0) {
          showNotice('已清理 ' + res.succeededCount + ' 个已归档会话，失败 ' + res.failedCount + ' 个' + summarizeFailures(res.results), false);
        } else {
          showNotice('已永久清空全部 ' + res.succeededCount + ' 个已归档会话', true);
        }
        await loadAll();
      }

      els.optConfirm.addEventListener('change', saveSettings);
      els.optHeader.addEventListener('change', saveSettings);
      els.optActive.addEventListener('change', saveSettings);
      els.btnRefresh.addEventListener('click', loadAll);
      els.searchInput.addEventListener('input', function () {
        state.search = els.searchInput.value;
        renderRows();
      });

      document.querySelectorAll('.tab').forEach(function (btn) {
        btn.addEventListener('click', function () {
          document.querySelectorAll('.tab').forEach(function (b) { b.classList.remove('active'); });
          btn.classList.add('active');
          state.filter = btn.getAttribute('data-filter') || 'archived';
          renderRows();
        });
      });

      els.chkAll.addEventListener('change', function () {
        var list = filteredSessions();
        list.forEach(function (s) {
          if (els.chkAll.checked) state.selected.add(s.sessionId);
          else state.selected.delete(s.sessionId);
        });
        renderRows();
      });

      els.btnDeleteSelected.addEventListener('click', function () {
        var ids = Array.from(state.selected);
        if (ids.length === 0) return;
        askConfirm(
          '批量永久删除 ' + ids.length + ' 个会话',
          '确定要永久删除选中的 ' + ids.length + ' 个会话吗？\\n\\n所有本地对话记录及关联子会话都将被永久移除，无法撤销。',
          function () { return performBatchDelete(ids); }
        );
      });

      els.btnCleanArchived.addEventListener('click', function () {
        var archivedCount = state.sessions.filter(function (s) { return s.archived; }).length;
        if (archivedCount === 0) return;
        askConfirm(
          '清空全部已归档会话',
          '确定要永久删除全部 ' + archivedCount + ' 个已归档会话吗？\\n\\n此操作无法撤销。',
          performCleanArchived
        );
      });

      els.confirmCancel.addEventListener('click', closeConfirm);
      els.confirmBackdrop.addEventListener('click', function (ev) {
        if (ev.target === els.confirmBackdrop) closeConfirm();
      });
      window.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && els.confirmBackdrop.classList.contains('open') && !state.busy) {
          closeConfirm();
        }
      });
      els.confirmOk.addEventListener('click', async function () {
        if (!state.pendingConfirm || state.busy) return;
        var fn = state.pendingConfirm;
        state.busy = true;
        els.confirmOk.disabled = true;
        els.confirmCancel.disabled = true;
        els.confirmOk.textContent = '正在删除…';
        try {
          await fn();
          state.busy = false;
          closeConfirm();
        } catch (err) {
          state.busy = false;
          closeConfirm();
          showNotice('删除失败：' + (err && err.message ? err.message : String(err)), false);
        }
      });

      loadAll();
    })();
  </script>
</body>
</html>`
}

export function createSessionDeleteHttpHandler(api: SessionDeleteApi) {
  return async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase()
    const rawUrl = req.url ?? '/'
    const parsedUrl = new URL(rawUrl, 'http://localhost')
    const pathname = normalizePluginRoutePath(parsedUrl.pathname)

    try {
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        sendHtml(res, renderSettingsDashboardHtml())
        return
      }

      if (method === 'GET' && pathname === '/api/status') {
        sendJson(res, 200, await api.getStatus())
        return
      }

      if (method === 'GET' && pathname === '/api/sessions') {
        const items = await api.listSessions()
        sendJson(res, 200, { ok: true, items })
        return
      }

      if (method === 'GET' && pathname === '/api/inspect') {
        const sessionId = parsedUrl.searchParams.get('sessionId') ?? ''
        const inspected = await api.inspectSession(sessionId)
        sendJson(res, inspected.ok ? 200 : 400, inspected)
        return
      }

      if (method === 'GET' && pathname === '/api/settings') {
        sendJson(res, 200, { ok: true, settings: api.getSettings() })
        return
      }

      if (method === 'POST' && pathname === '/api/settings') {
        const body = await readJsonBody(req)
        const patch: Partial<SessionDeleteSettings> = {}
        if (typeof body.confirmBeforeDelete === 'boolean') patch.confirmBeforeDelete = body.confirmBeforeDelete
        if (typeof body.showInHeaderMenu === 'boolean') patch.showInHeaderMenu = body.showInHeaderMenu
        if (typeof body.allowDeletingActive === 'boolean') patch.allowDeletingActive = body.allowDeletingActive
        const settings = api.updateSettings(patch)
        sendJson(res, 200, { ok: true, settings })
        return
      }

      if (method === 'POST' && pathname === '/api/delete') {
        const body = await readJsonBody(req)
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        const result = await api.deleteSession(sessionId)
        sendJson(res, result.ok ? 200 : 400, result)
        return
      }

      if (method === 'POST' && pathname === '/api/delete-batch') {
        const body = await readJsonBody(req)
        const sessionIds = Array.isArray(body.sessionIds)
          ? body.sessionIds.filter((x): x is string => typeof x === 'string')
          : []
        const result = await api.deleteBatch(sessionIds)
        sendJson(res, 200, result)
        return
      }

      if (method === 'POST' && pathname === '/api/delete-archived') {
        const result = await api.deleteAllArchived()
        sendJson(res, 200, result)
        return
      }

      sendJson(res, 404, { ok: false, code: 'NOT_FOUND', message: `Unknown route: ${method} ${pathname}` })
    } catch (error: unknown) {
      if (error instanceof HttpBodyError) {
        if (error.status === 413) {
          res.setHeader('Connection', 'close')
        }
        sendJson(res, error.status, { ok: false, code: error.code, message: error.message })
        if (error.status === 413) {
          try {
            req.destroy()
          } catch {
            // ignore
          }
        }
        return
      }
      const message = error instanceof Error ? error.message : String(error)
      sendJson(res, 500, { ok: false, code: 'INTERNAL_ERROR', message })
    }
  }
}

/**
 * dsh-pstack-workflow 浏览器入口（client.js）。
 *
 * 注册两处界面：
 * - settings.section 槽中的一个最小设置区块：potetoDefault 开关与
 *   gateMode 三选一（follow/on/off），经宿主 HTTP 接口
 *   /api/pstack-workflow/settings 读取与保存。
 * - conversation.view 槽中的会话标签页“pstack 状态”：展示当前会话的
 *   工作流状态，经 /api/pstack-workflow/session 读取并随会话事件刷新。
 *
 * 本文件是 window.__ModuleLoader__ 的模块定义（classic 浏览器产物），
 * 加载后除模块注册外没有副作用；除 require('react') 外不依赖任何 DSH
 * 客户端包，也不直接操作浏览器 DOM。
 */

(/** @type {any} */ (window)).__ModuleLoader__.load({
  id: 'dsh-pstack-workflow',

  /** @param {any} require 宿主模块表注入的 require（仅 react）。 */
  factory(require) {
    // 仓库不安装 @types/react；运行时由宿主模块表经 require 提供。
    // @ts-ignore -- 动态 require 的 'react' 无本地类型声明
    const React = require('react');
    const h = React.createElement;

    const NS = 'pstack-workflow';
    const SETTINGS_PATH = '/api/pstack-workflow/settings';
    const SESSION_PATH = '/api/pstack-workflow/session';
    const GATE_MODE_NAME = 'pstack-workflow-gate-mode';
    const GATE_MODES = ['follow', 'on', 'off'];
    const DEFAULT_SETTINGS = { potetoDefault: false, gateMode: 'follow' };

    const zh = {
      nav: 'pstack 工作流',
      sectionTitle: 'pstack 工作流设置',
      potetoDefaultLabel: '新会话默认开启工作流',
      potetoDefaultHelp: '新建主会话时默认开启 Poteto 工作流；已有会话不受影响。',
      gateModeLabel: '门禁默认行为',
      gateModeHelp: '控制工具门禁何时启用：跟随会话工作流、始终开启或始终关闭。',
      gateModeFollow: '跟随会话工作流',
      gateModeOn: '始终开启',
      gateModeOff: '始终关闭',
      saving: '正在保存…',
      saveSuccess: '已保存',
      saveFailed: '保存失败',
      loadFailed: '加载设置失败',
      statusTab: 'pstack 状态',
      statusTitle: 'pstack 工作流状态',
      statusLoading: '正在读取会话状态…',
      statusUnrecorded: '该会话没有 pstack 工作流记录（未启用）',
      statusRetry: '重试',
      statusRefreshFailed: '读取会话状态失败',
      statusWorkflowActive: '工作流激活',
      statusWorkflowEnabled: '会话工作流开关',
      statusGateMode: '门禁模式',
      statusGateEffective: '门禁是否生效',
      statusSkillLoaded: 'poteto-mode 技能',
      statusPlaybook: '当前阶段（playbook）',
      statusActive: '已激活',
      statusInactive: '未激活',
      statusOn: '已开启',
      statusOff: '已关闭',
      statusEffective: '已生效',
      statusNotEffective: '未生效',
      statusLoaded: '已加载',
      statusNotLoaded: '未加载',
      statusNotDeclared: '未申报',
      statusGateModeUnknown: '未知',
    };

    const en = {
      nav: 'pstack workflow',
      sectionTitle: 'pstack workflow settings',
      potetoDefaultLabel: 'Enable workflow by default for new sessions',
      potetoDefaultHelp: 'New primary sessions start with the Poteto workflow enabled. Existing sessions are unchanged.',
      gateModeLabel: 'Default gate behavior',
      gateModeHelp: 'When the tool gate is active: follow the session workflow, always on, or always off.',
      gateModeFollow: 'Follow session workflow',
      gateModeOn: 'Always on',
      gateModeOff: 'Always off',
      saving: 'Saving…',
      saveSuccess: 'Saved',
      saveFailed: 'Failed to save settings',
      loadFailed: 'Failed to load settings',
      statusTab: 'pstack status',
      statusTitle: 'pstack workflow status',
      statusLoading: 'Loading session status…',
      statusUnrecorded: 'This session has no pstack workflow record (not enabled)',
      statusRetry: 'Retry',
      statusRefreshFailed: 'Failed to load session status',
      statusWorkflowActive: 'Workflow active',
      statusWorkflowEnabled: 'Session workflow',
      statusGateMode: 'Gate mode',
      statusGateEffective: 'Gate effective',
      statusSkillLoaded: 'poteto-mode skill',
      statusPlaybook: 'Current stage (playbook)',
      statusActive: 'Active',
      statusInactive: 'Inactive',
      statusOn: 'On',
      statusOff: 'Off',
      statusEffective: 'Effective',
      statusNotEffective: 'Not effective',
      statusLoaded: 'Loaded',
      statusNotLoaded: 'Not loaded',
      statusNotDeclared: 'Not declared',
      statusGateModeUnknown: 'Unknown',
    };

    const COLORS = {
      labelPrimary: 'var(--dsw-alias-label-primary, #1f2328)',
      labelSecondary: 'var(--dsw-alias-label-secondary, #57606a)',
      border: 'var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12))',
      borderStrong: 'var(--dsw-alias-border-l4, rgba(127, 127, 127, 0.45))',
      cardFill: 'var(--dsw-alias-settings-card-fill, rgba(0, 0, 0, 0.03))',
      cardStroke: 'var(--dsw-alias-settings-card-stroke, rgba(0, 0, 0, 0.1))',
      accent: 'var(--dsw-alias-state-business-primary, #2563eb)',
      accentFill: 'var(--dsw-alias-button-primary-fill, #2563eb)',
      accentSoft: 'var(--dsw-alias-interactive-bg-hover, rgba(37, 99, 235, 0.08))',
      switchThumb: 'var(--dsw-alias-switch-thumb, #ffffff)',
      error: 'var(--dsw-alias-state-error-primary, #d1242f)',
      success: 'var(--dsw-alias-state-success-primary, #1a7f37)',
    };

    const styles = {
      root: { display: 'flex', flexDirection: 'column', gap: '16px', color: COLORS.labelPrimary, fontSize: '14px', lineHeight: 1.5 },
      title: { margin: 0, fontSize: '16px', fontWeight: 600, color: COLORS.labelPrimary },
      card: {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        padding: '14px 16px',
        border: '1px solid ' + COLORS.cardStroke,
        borderRadius: '10px',
        backgroundColor: COLORS.cardFill,
      },
      row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px' },
      rowText: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
      label: { fontSize: '14px', fontWeight: 500, color: COLORS.labelPrimary },
      help: { fontSize: '12px', color: COLORS.labelSecondary },
      modes: { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px' },
      status: { fontSize: '12px', minHeight: '18px', color: COLORS.labelSecondary },
      view: {
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        padding: '16px',
        overflowY: 'auto',
        boxSizing: 'border-box',
        minHeight: 0,
        color: COLORS.labelPrimary,
        fontSize: '14px',
        lineHeight: 1.5,
      },
      statusMessage: { margin: 0, fontSize: '13px', color: COLORS.labelSecondary },
      statusError: { margin: 0, fontSize: '13px', color: COLORS.error, wordBreak: 'break-word' },
      errorRow: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' },
      retryButton: {
        flex: 'none',
        padding: '4px 12px',
        border: '1px solid ' + COLORS.border,
        borderRadius: '6px',
        backgroundColor: 'transparent',
        color: COLORS.labelPrimary,
        font: 'inherit',
        fontSize: '13px',
        cursor: 'pointer',
      },
      statusList: { margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '12px' },
      statusLabel: { fontSize: '13px', color: COLORS.labelSecondary },
      statusValue: { margin: 0, fontWeight: 500, color: COLORS.labelPrimary, textAlign: 'right', wordBreak: 'break-word' },
    };

    /**
     * 规范化设置对象：只保留已知字段并保证类型。
     * @param {any} value 服务端返回的设置。
     * @returns {{ potetoDefault: boolean, gateMode: string }}
     */
    function normalizeSettings(value) {
      const source = value !== null && typeof value === 'object' ? value : {};
      return {
        potetoDefault: source.potetoDefault === true,
        gateMode: GATE_MODES.indexOf(source.gateMode) !== -1 ? source.gateMode : DEFAULT_SETTINGS.gateMode,
      };
    }

    /**
     * 从响应体与状态码提取可读的错误详情。
     * @param {any} body 已解析的 JSON 响应体（可能为 null）。
     * @param {any} response fetch 响应对象。
     * @returns {string} 错误详情；没有可用信息时返回空字符串。
     */
    function failureDetail(body, response) {
      if (body !== null && typeof body === 'object') {
        if (typeof body.error === 'string' && body.error !== '') return body.error;
        if (body.error !== null && typeof body.error === 'object' && typeof body.error.message === 'string') return body.error.message;
        if (typeof body.code === 'string' && body.code !== '') return body.code;
      }
      if (response !== null && typeof response === 'object' && typeof response.status === 'number' && response.status > 0) {
        return 'HTTP ' + response.status;
      }
      return '';
    }

    /**
     * 校验并解析 /api/pstack-workflow/settings 的响应。
     * @param {any} response fetch 响应对象。
     * @returns {Promise<{ potetoDefault: boolean, gateMode: string }>}
     */
    async function readSettingsResponse(response) {
      if (response === null || typeof response !== 'object') {
        throw new Error('');
      }
      /** @type {any} */
      let body = null;
      try {
        body = typeof response.json === 'function' ? await response.json() : null;
      } catch {
        // JSON 解析失败：保留 null，按无效响应处理。
      }
      const httpOk = response.ok === true
        || (response.ok === undefined && (typeof response.status !== 'number' || (response.status >= 200 && response.status < 300)));
      if (httpOk && body !== null && typeof body === 'object' && body.ok === true
        && body.settings !== null && typeof body.settings === 'object') {
        return normalizeSettings(body.settings);
      }
      throw new Error(failureDetail(body, response));
    }

    /**
     * 规范化会话状态对象：只保留已知字段，缺失或非法值按未激活/未知处理。
     * @param {any} value 服务端返回的 status 字段。
     * @returns {{ workflowEnabled: boolean, gateMode: string | null, active: boolean, playbook: string | null, skillLoaded: boolean }}
     */
    function normalizeSessionStatus(value) {
      const source = value !== null && typeof value === 'object' ? value : {};
      return {
        workflowEnabled: source.workflowEnabled === true,
        gateMode: GATE_MODES.indexOf(source.gateMode) !== -1 ? source.gateMode : null,
        active: source.active === true,
        playbook: typeof source.playbook === 'string' && source.playbook !== '' ? source.playbook : null,
        skillLoaded: source.skillLoaded === true,
      };
    }

    /**
     * 比较两次规范化后的会话状态是否完全相同。
     * @param {{ workflowEnabled: boolean, gateMode: string | null, active: boolean, playbook: string | null, skillLoaded: boolean }} left 上一次状态。
     * @param {{ workflowEnabled: boolean, gateMode: string | null, active: boolean, playbook: string | null, skillLoaded: boolean }} right 本次状态。
     * @returns {boolean}
     */
    function sameSessionStatus(left, right) {
      return left.workflowEnabled === right.workflowEnabled
        && left.gateMode === right.gateMode
        && left.active === right.active
        && left.playbook === right.playbook
        && left.skillLoaded === right.skillLoaded;
    }

    /**
     * 判断会话事件窗口变化是否可能影响 pstack 状态：忽略仅含 transient
     * 流式分片的 append，以及没有 entry 的 settle-assistant。
     * @param {any} change 会话事件源快照的 change 字段。
     * @returns {boolean}
     */
    function hasStatusRelevantChange(change) {
      if (change === null || typeof change !== 'object') return true;
      if (change.kind === 'settle-assistant') {
        return change.entry !== undefined && change.entry !== null;
      }
      if (Array.isArray(change.entries)) {
        return change.entries.some(function (entry) {
          return entry === null || typeof entry !== 'object' || entry.type !== 'transient';
        });
      }
      return true;
    }

    /**
     * 校验并解析 /api/pstack-workflow/session 的响应；404 表示该会话没有记录。
     * @param {any} response fetch 响应对象。
     * @returns {Promise<{ kind: 'unrecorded' } | { kind: 'ready', status: { workflowEnabled: boolean, gateMode: string | null, active: boolean, playbook: string | null, skillLoaded: boolean } }>}
     */
    async function readSessionStatusResponse(response) {
      if (response === null || typeof response !== 'object') {
        throw new Error('');
      }
      /** @type {any} */
      let body = null;
      try {
        body = typeof response.json === 'function' ? await response.json() : null;
      } catch {
        // JSON 解析失败：保留 null，按无效响应处理。
      }
      if (response.status === 404) {
        return { kind: 'unrecorded' };
      }
      const httpOk = response.ok === true
        || (response.ok === undefined && (typeof response.status !== 'number' || (response.status >= 200 && response.status < 300)));
      if (httpOk && body !== null && typeof body === 'object' && body.ok === true
        && body.status !== null && typeof body.status === 'object') {
        return { kind: 'ready', status: normalizeSessionStatus(body.status) };
      }
      throw new Error(failureDetail(body, response));
    }

    /**
     * @param {any} err 捕获到的错误。
     * @returns {string}
     */
    function errorDetail(err) {
      if (err !== null && typeof err === 'object' && typeof err.message === 'string') return err.message;
      if (typeof err === 'string') return err;
      return '';
    }

    /**
     * 拼接本地化前缀与错误详情。
     * @param {string} base 本地化前缀文案。
     * @param {any} err 捕获到的错误。
     * @returns {string}
     */
    function withDetail(base, err) {
      const detail = errorDetail(err);
      return detail === '' ? base : base + ': ' + detail;
    }

    /**
     * @param {any} ctx 宿主注入的客户端上下文（slots、locale）。
     */
    function apply(ctx) {
      ctx.effect(function () {
        return ctx.locale.register(NS, { zh: zh, en: en });
      }, 'pstack-workflow: locale');

      const t = ctx.locale.bind(NS);

      /**
       * 渲染 pstack 工作流设置区块。
       * @returns {any} React 元素树。
       */
      function SettingsSection() {
        const [settings, setSettings] = React.useState(/** @type {any} */ (null));
        const [saving, setSaving] = React.useState(false);
        const [error, setError] = React.useState(/** @type {any} */ (null));
        const [notice, setNotice] = React.useState(/** @type {any} */ (null));

        React.useEffect(function () {
          let cancelled = false;
          async function load() {
            try {
              const response = await fetch(SETTINGS_PATH, {
                headers: { accept: 'application/json' },
              });
              const loaded = await readSettingsResponse(response);
              if (cancelled) return;
              setSettings(loaded);
              setError(null);
            } catch (err) {
              if (cancelled) return;
              setError(withDetail(t('loadFailed'), err));
            }
          }
          void load();
          return function () {
            cancelled = true;
          };
        }, []);

        /**
         * 提交完整设置到宿主；成功以响应 settings 更新，失败保留上次成功值。
         * @param {{ potetoDefault: boolean, gateMode: string }} next 待保存的完整设置。
         */
        async function persist(next) {
          if (saving || settings === null) return;
          setSaving(true);
          setError(null);
          setNotice(null);
          try {
            const response = await fetch(SETTINGS_PATH, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                accept: 'application/json',
              },
              body: JSON.stringify({ potetoDefault: next.potetoDefault, gateMode: next.gateMode }),
            });
            const updated = await readSettingsResponse(response);
            setSettings(updated);
            setNotice(t('saveSuccess'));
          } catch (err) {
            setError(withDetail(t('saveFailed'), err));
          } finally {
            setSaving(false);
          }
        }

        const loaded = settings !== null;
        const busy = !loaded || saving;
        const potetoDefault = loaded && settings.potetoDefault === true;
        const gateMode = loaded && GATE_MODES.indexOf(settings.gateMode) !== -1
          ? settings.gateMode
          : DEFAULT_SETTINGS.gateMode;

        const switchButton = h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': potetoDefault,
          'aria-label': t('potetoDefaultLabel'),
          disabled: busy,
          onClick: function () {
            if (busy) return;
            void persist({ potetoDefault: !potetoDefault, gateMode: gateMode });
          },
          style: {
            position: 'relative',
            flex: 'none',
            width: '40px',
            height: '22px',
            padding: 0,
            border: 'none',
            borderRadius: '999px',
            cursor: busy ? 'not-allowed' : 'pointer',
            backgroundColor: potetoDefault ? COLORS.accentFill : COLORS.borderStrong,
            opacity: busy ? 0.6 : 1,
            transition: 'background-color 120ms ease',
          },
        }, h('span', {
          'aria-hidden': true,
          style: {
            position: 'absolute',
            top: '2px',
            left: potetoDefault ? '20px' : '2px',
            width: '18px',
            height: '18px',
            borderRadius: '50%',
            backgroundColor: COLORS.switchThumb,
            boxShadow: '0 1px 2px rgba(0, 0, 0, 0.25)',
            transition: 'left 120ms ease',
          },
        }));

        const gateOptions = [
          { value: 'follow', label: t('gateModeFollow') },
          { value: 'on', label: t('gateModeOn') },
          { value: 'off', label: t('gateModeOff') },
        ];

        const modesGroup = h('div', {
          role: 'radiogroup',
          'aria-label': t('gateModeLabel'),
          style: styles.modes,
        }, gateOptions.map(function (option) {
          const checked = gateMode === option.value;
          return h('label', {
            key: option.value,
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 10px',
              borderRadius: '8px',
              border: '1px solid ' + (checked ? COLORS.accent : COLORS.border),
              backgroundColor: checked ? COLORS.accentSoft : 'transparent',
              color: COLORS.labelPrimary,
              fontSize: '13px',
              cursor: busy ? 'not-allowed' : 'pointer',
              opacity: busy ? 0.6 : 1,
            },
          }, h('input', {
            type: 'radio',
            role: 'radio',
            name: GATE_MODE_NAME,
            value: option.value,
            checked: checked,
            'aria-checked': checked,
            disabled: busy,
            onChange: function () {
              if (checked || busy) return;
              void persist({ potetoDefault: potetoDefault, gateMode: option.value });
            },
            style: {
              margin: 0,
              accentColor: COLORS.accent,
            },
          }), h('span', null, option.label));
        }));

        let statusText = '';
        let statusColor = COLORS.labelSecondary;
        if (saving) {
          statusText = t('saving');
        } else if (error !== null) {
          statusText = error;
          statusColor = COLORS.error;
        } else if (notice !== null) {
          statusText = notice;
          statusColor = COLORS.success;
        }

        return h('section', { style: styles.root, 'aria-label': t('sectionTitle') },
          h('h2', { style: styles.title }, t('sectionTitle')),
          h('div', { style: styles.card },
            h('div', { style: styles.row },
              h('div', { style: styles.rowText },
                h('span', { style: styles.label }, t('potetoDefaultLabel')),
                h('span', { style: styles.help }, t('potetoDefaultHelp'))),
              switchButton),
            h('div', { style: styles.row },
              h('div', { style: styles.rowText },
                h('span', { style: styles.label }, t('gateModeLabel')),
                h('span', { style: styles.help }, t('gateModeHelp'))),
              modesGroup),
            h('div', { role: 'status', 'aria-live': 'polite', style: { color: statusColor, fontSize: styles.status.fontSize, minHeight: styles.status.minHeight } }, statusText)));
      }

      /**
       * @param {string | null} mode 规范化后的门禁模式。
       * @returns {string}
       */
      function gateModeLabel(mode) {
        if (mode === 'follow') return t('gateModeFollow');
        if (mode === 'on') return t('gateModeOn');
        if (mode === 'off') return t('gateModeOff');
        return t('statusGateModeUnknown');
      }

      /**
       * 渲染会话标签页“pstack 状态”。
       * @param {{ sessionId?: string }} [props] 会话级槽位注入的标准 props。
       * @returns {any} React 元素树。
       */
      function StatusView(props) {
        const sessionId = props !== null && typeof props === 'object' && typeof props.sessionId === 'string'
          ? props.sessionId
          : '';
        const [state, setState] = React.useState(/** @type {any} */ ({ kind: 'loading' }));
        const [reloadKey, setReloadKey] = React.useState(0);

        React.useEffect(function () {
          let cancelled = false;
          let inFlight = false;
          let pending = false;

          async function load() {
            if (cancelled) return;
            if (inFlight) {
              pending = true;
              return;
            }
            inFlight = true;
            try {
              const response = await fetch(SESSION_PATH + '?id=' + encodeURIComponent(sessionId), {
                headers: { accept: 'application/json' },
              });
              const next = await readSessionStatusResponse(response);
              if (cancelled) return;
              setState(function (prev) {
                if (prev !== null && typeof prev === 'object' && prev.kind === 'ready' && next.kind === 'ready'
                  && sameSessionStatus(prev.status, next.status)) {
                  return prev;
                }
                return next;
              });
            } catch (err) {
              if (cancelled) return;
              setState({ kind: 'error', message: withDetail(t('statusRefreshFailed'), err) });
            } finally {
              inFlight = false;
              if (!cancelled && pending) {
                pending = false;
                void load();
              }
            }
          }

          let binding;
          if (ctx.sessions && typeof ctx.sessions.binding === 'function') {
            try {
              binding = ctx.sessions.binding(sessionId);
            } catch {
              binding = undefined;
            }
          }
          const eventSource = binding && binding.eventSource;
          let unsubscribe;
          if (eventSource && typeof eventSource.subscribe === 'function') {
            try {
              unsubscribe = eventSource.subscribe(function () {
                let relevant = true;
                if (typeof eventSource.getSnapshot === 'function') {
                  try {
                    const snapshot = eventSource.getSnapshot();
                    relevant = hasStatusRelevantChange(snapshot && snapshot.change);
                  } catch {
                    relevant = true;
                  }
                }
                if (relevant) void load();
              });
            } catch {
              unsubscribe = undefined;
            }
          }

          setState(function (prev) {
            return prev.kind === 'loading' ? prev : { kind: 'loading' };
          });
          void load();

          return function () {
            cancelled = true;
            if (typeof unsubscribe === 'function') {
              try {
                unsubscribe();
              } catch {
                // 忽略取消订阅时的异常，避免阻断卸载清理。
              }
            }
          };
        }, [sessionId, reloadKey]);

        /** @type {any} */
        let content;
        if (state.kind === 'ready') {
          const status = state.status;
          const rows = [
            { key: 'workflowActive', label: t('statusWorkflowActive'), value: status.active ? t('statusActive') : t('statusInactive') },
            { key: 'workflowEnabled', label: t('statusWorkflowEnabled'), value: status.workflowEnabled ? t('statusOn') : t('statusOff') },
            { key: 'gateMode', label: t('statusGateMode'), value: gateModeLabel(status.gateMode) },
            { key: 'gateEffective', label: t('statusGateEffective'), value: status.active ? t('statusEffective') : t('statusNotEffective') },
            { key: 'skillLoaded', label: t('statusSkillLoaded'), value: status.skillLoaded ? t('statusLoaded') : t('statusNotLoaded') },
            { key: 'playbook', label: t('statusPlaybook'), value: status.playbook === null ? t('statusNotDeclared') : status.playbook },
          ];
          content = h('dl', { style: styles.statusList }, rows.map(function (row) {
            return h('div', { key: row.key, style: styles.row },
              h('dt', { style: styles.statusLabel }, row.label),
              h('dd', { style: styles.statusValue }, row.value));
          }));
        } else if (state.kind === 'error') {
          content = h('div', { style: styles.errorRow },
            h('p', { role: 'status', 'aria-live': 'polite', style: styles.statusError }, state.message),
            h('button', {
              type: 'button',
              style: styles.retryButton,
              onClick: function () {
                setReloadKey(function (count) { return count + 1; });
              },
            }, t('statusRetry')));
        } else {
          content = h('p', {
            role: 'status',
            'aria-live': 'polite',
            style: styles.statusMessage,
          }, state.kind === 'unrecorded' ? t('statusUnrecorded') : t('statusLoading'));
        }

        return h('section', { style: styles.view, 'aria-label': t('statusTitle') },
          h('h2', { style: styles.title }, t('statusTitle')),
          h('div', { style: styles.card }, content));
      }

      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: 'pstack-workflow',
          order: 30,
          label: function () { return t('nav'); },
          locale: NS,
        }, SettingsSection);
      });

      ctx.slots.inject('conversation.view', function () {
        return ctx.slots.register({
          name: 'conversation.view',
          id: 'pstack-status',
          order: 50,
          locale: NS,
          label: function () { return t('statusTab'); },
        }, StatusView);
      });
    }

    return {
      inject: ['slots', 'locale', 'sessions'],
      apply: apply,
    };
  },
});

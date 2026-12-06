/**
 * Client half of the tool-context-slim bundle.
 *
 * The bundle's own page on the Plugins page shows the size of the compressed
 * tool schemas, what they save, and the button that recomputes the summaries.
 */
window.__ModuleLoader__.load({
  id: '@local/tool-context-slim',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useState } = React;

    const ROUTE = '/dsh-tool-context-slim';

    const CSS = `
.tcs-root { display: flex; flex-direction: column; gap: 12px; color: var(--dsw-alias-label-primary); font: var(--dsw-font-xs-13); }
.tcs-note { color: var(--dsw-alias-label-caption); font-size: 12px; margin: 0; }
.tcs-stale { color: var(--dsw-alias-state-warning-primary, var(--dsw-alias-label-caption)); font-size: 12px; margin: 0; }
.tcs-error { color: var(--dsw-alias-state-danger-primary, var(--dsw-alias-label-caption)); font-size: 12px; margin: 0; }
.tcs-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; }
.tcs-cell { border: 0.5px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); padding: 10px 12px; }
.tcs-cellLabel { color: var(--dsw-alias-label-caption); font-size: 12px; }
.tcs-cellValue { color: var(--dsw-alias-label-primary); font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
.tcs-actions { display: flex; align-items: center; gap: 10px; }
.tcs-button { padding: 6px 14px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; cursor: pointer; }
.tcs-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.tcs-button:disabled { opacity: 0.6; cursor: default; }
.tcs-button:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
`;

    /** The dictionary of this plugin, in the locales the bundle ships. */
    const DICTIONARIES = {
      en: {
        note: 'The compression is not dynamic: the summaries are recomputed when an agent loads with a changed tool set, or when you press the button.',
        refresh: 'Refresh summaries',
        refreshing: 'Refreshing…',
        tools: 'Tools',
        before: 'Before',
        after: 'After',
        saved: 'Saved',
        computed: 'Last recompute',
        stale: 'The tool set changed since the last recompute. Live agents keep their old summaries until they reload or you press the button.',
        failed: 'The summaries could not be recomputed.',
      },
      ru: {
        note: 'Сжатие не динамическое: сводки пересчитываются при загрузке агента с изменившимся набором инструментов или по кнопке.',
        refresh: 'Обновить сводки',
        refreshing: 'Обновляем…',
        tools: 'Инструментов',
        before: 'До',
        after: 'После',
        saved: 'Экономия',
        computed: 'Последний пересчёт',
        stale: 'Набор инструментов изменился после последнего пересчёта. Живые агенты сохранят прежние сводки, пока не перезагрузятся и пока не нажата кнопка.',
        failed: 'Сводки не удалось пересчитать.',
      },
    };

    /**
     * Put the stylesheet into the document head. Every instance owns its own
     * element and removes it on disposal, so a reload never leaves a stale
     * stylesheet behind.
     * @returns {Element|undefined} the style element, when it was installed.
     */
    function installStyles() {
      if (typeof document === 'undefined') return undefined;
      const style = document.createElement('style');
      style.id = 'tcs-styles';
      style.textContent = CSS;
      (document.head ?? document.documentElement).append(style);
      return style;
    }

    /** Read one JSON route of the host plugin. */
    async function getJson(url) {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    }

    /** The number of characters, grouped for reading. */
    function chars(value) {
      return Number.isFinite(value) ? value.toLocaleString() : '—';
    }

    /** The moment of a timestamp, or a dash without one. */
    function moment(value) {
      if (!Number.isFinite(value) || value <= 0) return '—';
      return new Date(value).toLocaleString();
    }

    /** One labelled number of the status. */
    function Cell({ label, value }) {
      return h('div', { className: 'tcs-cell' },
        h('div', { className: 'tcs-cellLabel' }, label),
        h('div', { className: 'tcs-cellValue' }, value));
    }

    /** The page of the plugin: the size of the schemas and the refresh button. */
    function StatusPage({ t }) {
      const [status, setStatus] = useState(null);
      const [busy, setBusy] = useState(false);
      const [failed, setFailed] = useState(false);

      const load = useCallback(async () => {
        try {
          setStatus(await getJson(`${ROUTE}/status`));
          setFailed(false);
        } catch {
          setFailed(true);
        }
      }, []);

      useEffect(() => { void load(); }, [load]);

      const refresh = useCallback(async () => {
        setBusy(true);
        try {
          const response = await fetch(`${ROUTE}/refresh`, { method: 'POST', credentials: 'same-origin' });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          setStatus(await response.json());
          setFailed(false);
        } catch {
          setFailed(true);
        } finally {
          setBusy(false);
        }
      }, []);

      return h('div', { className: 'tcs-root' },
        h('p', { className: 'tcs-note' }, t('note')),
        h('div', { className: 'tcs-grid' },
          h(Cell, { key: 'tools', label: t('tools'), value: status ? String(status.tools) : '—' }),
          h(Cell, { key: 'before', label: t('before'), value: status ? chars(status.before) : '—' }),
          h(Cell, { key: 'after', label: t('after'), value: status ? chars(status.after) : '—' }),
          h(Cell, {
            key: 'saved',
            label: t('saved'),
            value: status ? `${chars(status.saved)} (${status.savedPercent}%)` : '—',
          }),
          h(Cell, { key: 'computed', label: t('computed'), value: status ? moment(status.computedAt) : '—' })),
        status && status.stale ? h('p', { className: 'tcs-stale' }, t('stale')) : null,
        failed ? h('p', { className: 'tcs-error' }, t('failed')) : null,
        h('div', { className: 'tcs-actions' },
          h('button', {
            type: 'button',
            className: 'tcs-button',
            disabled: busy,
            onClick: () => { void refresh(); },
          }, busy ? t('refreshing') : t('refresh'))));
    }

    /** The bundle's configuration: the status of the compression and the refresh button. */
    function Card(props) {
      return h(StatusPage, { t: props.t });
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const style = installStyles();
          return () => {
            style?.remove();
          };
        });
        const ns = 'toolContextSlim';
        ctx.effect(() => ctx.locale.register(ns, DICTIONARIES));
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: '@local/tool-context-slim',
          locale: ns,
        }, Card));
      },
    };
  },
});

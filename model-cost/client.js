/**
 * Client half of the model-cost bundle.
 *
 * Two surfaces:
 *   - a composer dock pill showing the running session's cost;
 *   - a Conversation view tab listing the session's models and the spend per
 *     model over a chosen period, across every session.
 *
 * Both read the host's JSON routes; the prices themselves live in the file
 * the host reports, so editing that file changes the numbers everywhere.
 */
window.__ModuleLoader__.load({
  id: '@local/model-cost',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    const ROUTE = '/dsh-model-cost';
    const POLL_MS = 5000;
    /** Label of this plugin's View tab; the pill opens the tab by that label. */
    const VIEW_LABEL = 'Стоимость';

    const CSS = `
.dcm-root { display: flex; flex-direction: column; gap: 16px; padding: 16px; color: var(--dsw-alias-label-primary); font: var(--dsw-font-xs-13); }
.dcm-title { font-size: 15px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dcm-sub { color: var(--dsw-alias-label-caption); font-size: 12px; }
.dcm-panel { border: 0.5px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.dcm-panelHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dcm-panelTitle { font-weight: 600; }
.dcm-panelBody { padding: 0; }
.dcm-table { width: 100%; border-collapse: collapse; }
.dcm-table th, .dcm-table td { padding: 7px 14px; text-align: end; white-space: nowrap; }
.dcm-table th:first-child, .dcm-table td:first-child { text-align: start; }
.dcm-table thead th { color: var(--dsw-alias-label-caption); font-weight: 500; font-size: 12px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dcm-table tbody tr + tr td { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dcm-model { color: var(--dsw-alias-label-primary); }
.dcm-provider { color: var(--dsw-alias-label-caption); font-size: 12px; }
.dcm-totalRow td { font-weight: 600; color: var(--dsw-alias-label-primary); }
.dcm-unpriced { color: var(--dsw-alias-state-warning-primary, var(--dsw-alias-label-caption)); font-size: 12px; }
.dcm-empty { padding: 14px; color: var(--dsw-alias-label-tertiary); }
.dcm-periods { display: flex; gap: 6px; flex-wrap: wrap; }
.dcm-period { padding: 4px 10px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; cursor: pointer; }
.dcm-period:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dcm-period[data-active='true'] { border-color: var(--dsw-alias-border-l3); color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
.dcm-note { padding: 9px 14px 0; color: var(--dsw-alias-label-caption); font-size: 12px; }
.dcm-dates { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-caption); }
.dcm-dates input { padding: 3px 6px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-xs); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; }
.dcm-pill { display: inline-flex; align-items: center; gap: 6px; margin: 0; padding: 3px 9px; border: 0.5px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3)); border-radius: var(--dsw-radius-sm, 6px); background: var(--dsw-alias-bg-layer-1, transparent); color: var(--dsw-alias-label-secondary, #6b7280); font: var(--dsw-font-xs-13); -webkit-appearance: none; appearance: none; cursor: pointer; }
.dcm-pill:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12)); color: var(--dsw-alias-label-primary, #111827); }
.dcm-pill:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dcm-pillValue { font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary, #111827); }
.dcm-pillLabel { color: var(--dsw-alias-label-caption, #6b7280); }
.dcm-pillEmpty { color: var(--dsw-alias-label-caption, #6b7280); }
`;

    /**
     * Put the stylesheet into the document head.
     *
     * The composer dock pill is on screen from the start, before this plugin's
     * View tab was ever opened, so the rules cannot live inside a component:
     * without them the pill falls back to the browser's default button look,
     * which is a white box with white text in the dark theme.
     * @returns {void}
     */
    function installStyles() {
      if (typeof document === 'undefined') return;
      if (document.getElementById('dcm-styles') !== null) return;
      const style = document.createElement('style');
      style.id = 'dcm-styles';
      style.textContent = CSS;
      (document.head ?? document.documentElement).append(style);
    }

    /** Read one JSON route of the host plugin. */
    async function getJson(url) {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    }

    /** Format a money amount with the currency code beside it. */
    function money(amount, currency) {
      const value = Number.isFinite(amount) ? amount : 0;
      const text = value.toLocaleString('ru-RU', { maximumFractionDigits: 4 });
      return currency ? `${text} ${currency}` : text;
    }

    /** Format a token count. */
    function tokens(count) {
      const value = Number.isFinite(count) ? count : 0;
      return value.toLocaleString('ru-RU');
    }

    /** The local calendar day of today, as `YYYY-MM-DD`. */
    function today() {
      const now = new Date();
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const day = String(now.getDate()).padStart(2, '0');
      return `${now.getFullYear()}-${month}-${day}`;
    }

    /** The day `days` before today, as `YYYY-MM-DD`. */
    function daysAgo(days) {
      const now = new Date();
      now.setDate(now.getDate() - days);
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const day = String(now.getDate()).padStart(2, '0');
      return `${now.getFullYear()}-${month}-${day}`;
    }

    /** The period presets offered by the view. */
    const PERIODS = [
      { id: 'today', label: 'Сегодня' },
      { id: '7d', label: '7 дней' },
      { id: '30d', label: '30 дней' },
      { id: 'all', label: 'Всё время' },
    ];

    /** The from/to days of one period preset. */
    function periodRange(period, custom) {
      if (period === 'today') return { from: today(), to: today() };
      if (period === '7d') return { from: daysAgo(6), to: today() };
      if (period === '30d') return { from: daysAgo(29), to: today() };
      if (period === 'custom') return { from: custom.from || daysAgo(29), to: custom.to || today() };
      return { from: null, to: null };
    }

    /** One model row of a spend table. */
    function ModelRow({ row, total }) {
      return h('tr', null,
        h('td', null,
          h('div', { className: 'dcm-model' }, row.model || '—'),
          h('div', { className: 'dcm-provider' }, row.provider)),
        h('td', null, tokens(row.input)),
        h('td', null, tokens(row.output)),
        h('td', null, tokens(row.cacheRead)),
        h('td', null, tokens(row.calls)),
        h('td', null,
          money(row.cost, row.currency),
          row.priced ? null : h('div', { className: 'dcm-unpriced' }, 'нет цены')));
    }

    /** The header row of a spend table. */
    function TableHead() {
      return h('thead', null,
        h('tr', null,
          h('th', null, 'Модель'),
          h('th', null, 'Вход'),
          h('th', null, 'Выход'),
          h('th', null, 'Кэш чтение'),
          h('th', null, 'Вызовы'),
          h('th', null, 'Стоимость')));
    }

    /** One spend table: every model, then the total row. */
    function SpendTable({ report }) {
      if (!report) return h('div', { className: 'dcm-empty' }, 'Загрузка…');
      if (report.models.length === 0) {
        return h('div', { className: 'dcm-empty' }, 'В выбранном периоде нет ни одного вызова модели.');
      }
      return h('table', { className: 'dcm-table' },
        h(TableHead, null),
        h('tbody', null,
          report.models.map((row, index) => h(ModelRow, { key: index, row })),
          h('tr', { className: 'dcm-totalRow' },
            h('td', null, 'Итого'),
            h('td', null, tokens(report.models.reduce((sum, row) => sum + row.input, 0))),
            h('td', null, tokens(report.models.reduce((sum, row) => sum + row.output, 0))),
            h('td', null, tokens(report.models.reduce((sum, row) => sum + row.cacheRead, 0))),
            h('td', null, tokens(report.models.reduce((sum, row) => sum + row.calls, 0))),
            h('td', null, report.totals.map((total) => money(total.cost, total.currency)).join(' · ')))));
    }

    /** One panel of the view. */
    function Panel({ title, extra, children }) {
      return h('section', { className: 'dcm-panel' },
        h('div', { className: 'dcm-panelHead' },
          h('span', { className: 'dcm-panelTitle' }, title),
          extra),
        h('div', { className: 'dcm-panelBody' }, children));
    }

    /**
     * Open this plugin's View tab.
     *
     * The Conversation View tab row owns the visible tab, and it is the only
     * place that can select one. The pill therefore finds the tab button by
     * its label inside the closest ancestor that holds a tab strip, and
     * clicks it the way a user would.
     * @param {Element|null} node - the pill element, used to scope the search.
     * @returns {void}
     */
    function openCostTab(node) {
      if (typeof document === 'undefined') return;
      let scope = node ?? null;
      while (scope !== null && typeof scope.querySelector === 'function'
        && scope.querySelector('[data-conversation-tabs]') === null) {
        scope = scope.parentElement;
      }
      const roots = scope !== null && typeof scope.querySelectorAll === 'function'
        ? [scope, document]
        : [document];
      for (const root of roots) {
        const tabs = root.querySelectorAll('button[role="tab"]');
        for (const tab of tabs) {
          if ((tab.textContent ?? '').trim() === VIEW_LABEL) {
            tab.click();
            return;
          }
        }
      }
    }

    /**
     * The composer dock pill: the running session's cost so far.
     */
    function CostPill({ sessionId }) {
      const [report, setReport] = useState(null);
      const [failed, setFailed] = useState(false);
      const buttonRef = useRef(null);

      const load = useCallback(async () => {
        try {
          const payload = await getJson(`${ROUTE}/session?id=${encodeURIComponent(sessionId)}`);
          setReport(payload);
          setFailed(false);
        } catch {
          setFailed(true);
        }
      }, [sessionId]);

      useEffect(() => {
        void load();
        const timer = setInterval(() => { void load(); }, POLL_MS);
        return () => clearInterval(timer);
      }, [load]);

      const total = report?.totals?.[0];
      return h('button', {
        type: 'button',
        className: 'dcm-pill',
        ref: buttonRef,
        title: 'Стоимость сессии',
        onClick: () => openCostTab(buttonRef.current),
      },
        h('span', { className: 'dcm-pillLabel' }, 'Стоимость'),
        h('span', { className: 'dcm-pillValue' },
          failed
            ? h('span', { className: 'dcm-pillEmpty' }, '—')
            : total === undefined
              ? h('span', { className: 'dcm-pillEmpty' }, '—')
              : money(total.cost, total.currency)));
    }

    /**
     * The Conversation view tab: this session's models, and the spend per
     * model over a chosen period across every session.
     */
    function CostView({ sessionId }) {
      const [session, setSession] = useState(null);
      const [summary, setSummary] = useState(null);
      const [period, setPeriod] = useState('7d');
      const [scope, setScope] = useState('session');
      const [custom, setCustom] = useState({ from: daysAgo(29), to: today() });

      const range = useMemo(() => periodRange(period, custom), [period, custom]);

      const load = useCallback(async () => {
        try {
          const query = range.from === null
            ? `${ROUTE}/summary`
            : `${ROUTE}/summary?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;
          const scopeQuery = scope === 'tree' ? '&scope=tree' : '';
          const [sessionPayload, summaryPayload] = await Promise.all([
            getJson(`${ROUTE}/session?id=${encodeURIComponent(sessionId)}${scopeQuery}`),
            getJson(query),
          ]);
          setSession(sessionPayload);
          setSummary(summaryPayload);
        } catch {
          setSession(null);
          setSummary(null);
        }
      }, [sessionId, scope, range.from, range.to]);

      useEffect(() => {
        void load();
        const timer = setInterval(() => { void load(); }, POLL_MS);
        return () => clearInterval(timer);
      }, [load]);

      const periodButtons = h('div', { className: 'dcm-periods' },
        PERIODS.map((item) => h('button', {
          key: item.id,
          type: 'button',
          className: 'dcm-period',
          'data-active': period === item.id ? 'true' : 'false',
          onClick: () => setPeriod(item.id),
        }, item.label)),
        h('button', {
          type: 'button',
          className: 'dcm-period',
          'data-active': period === 'custom' ? 'true' : 'false',
          onClick: () => setPeriod('custom'),
        }, 'Свой период'),
        period === 'custom'
          ? h('span', { className: 'dcm-dates' },
            h('input', {
              type: 'date',
              value: custom.from,
              onChange: (event) => setCustom((current) => ({ ...current, from: event.target.value })),
            }),
            h('span', null, '—'),
            h('input', {
              type: 'date',
              value: custom.to,
              onChange: (event) => setCustom((current) => ({ ...current, to: event.target.value })),
            }))
          : null);

      const scopeButtons = h('div', { className: 'dcm-periods' },
        h('button', {
          key: 'session',
          type: 'button',
          className: 'dcm-period',
          'data-active': scope === 'session' ? 'true' : 'false',
          onClick: () => setScope('session'),
        }, 'Только эта сессия'),
        h('button', {
          key: 'tree',
          type: 'button',
          className: 'dcm-period',
          'data-active': scope === 'tree' ? 'true' : 'false',
          onClick: () => setScope('tree'),
        }, 'Сессия + субагенты'));

      const familySize = session?.sessionCount ?? 1;
      const scopeNote = scope === 'tree'
        ? familySize > 1
          ? `Дерево сессии: ${familySize} сессий (эта и ${familySize - 1} субагентов).`
          : 'Дерево сессии: субагентов нет.'
        : 'Только эта сессия, без субагентов.';

      return h('div', { className: 'dcm-root' },
        h('div', { className: 'dcm-title' }, 'Стоимость использования моделей'),
        h('div', { className: 'dcm-sub' },
          'Цены берутся из файла ',
          h('code', null, session?.pricesFile ?? summary?.pricesFile ?? ''),
          '. Отредактируйте его и обновите страницу — суммы пересчитаются.'),
        h(Panel, { title: 'Эта сессия', extra: scopeButtons },
          h('div', { className: 'dcm-note' }, scopeNote),
          h(SpendTable, { report: session })),
        h(Panel, { title: 'Затраты по моделям за период', extra: periodButtons },
          h('div', { className: 'dcm-note' },
            'Охват: все сессии профиля за выбранный период. Для сравнения с dsh-context переключите охват выше на «Сессия + субагенты».'),
          h(SpendTable, { report: summary })));
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        installStyles();

        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'model-cost',
            order: 2,
          }, CostPill));

        ctx.slots.inject('conversation.view', () =>
          ctx.slots.register({
            name: 'conversation.view',
            id: 'model-cost',
            order: 10,
            label: () => 'Стоимость',
          }, CostView));
      },
    };
  },
});

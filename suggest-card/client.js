/**
 * Client half of the suggest-card bundle.
 *
 * Registers a keyed `tool.call.toolview` entry for the wire tool name
 * `suggest_next_steps` and renders every recommendation with all six fields
 * (intro, prompt, reason, gain, cost, priority) in full, without truncation.
 *
 * The data comes ONLY from the recorded call arguments (`argsRaw`), never from
 * the tool result: the plugin clips its own result and its client chips, while
 * the arguments keep the original, uncut text.
 */
window.__ModuleLoader__.load({
  id: '@local/suggest-card',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useMemo, useRef, useState } = React;

    const TOOL_KEY = 'suggest_next_steps';
    const COPY_FEEDBACK_MS = 1500;

    const CSS = `
.dsc-root { display: flex; flex-direction: column; color: var(--dsw-alias-label-primary); font: var(--dsw-font-xs-13); }
.dsc-head { display: flex; align-items: center; gap: 8px; min-height: 24px; padding: 0; border: 0; background: none; color: var(--dsw-alias-label-secondary); font: inherit; text-align: start; cursor: pointer; }
.dsc-head:hover { color: var(--dsw-alias-label-primary); }
.dsc-head:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 3px; border-radius: var(--dsw-radius-xs); }
.dsc-chevron { flex: none; width: 0; height: 0; border-top: 4px solid transparent; border-bottom: 4px solid transparent; border-left: 6px solid currentColor; }
.dsc-chevron[data-open='true'] { transform: rotate(90deg); }
.dsc-title { font-weight: 500; overflow-wrap: anywhere; }
.dsc-count { color: var(--dsw-alias-label-caption); }
.dsc-body { margin: 4px 0 4px 4px; border: 0.5px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-markdown-code-block); overflow: hidden; }
.dsc-list { list-style: none; margin: 0; padding: 0; }
.dsc-item { padding: 10px 14px; }
.dsc-item + .dsc-item { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsc-itemHead { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.dsc-intro { font-weight: 600; color: var(--dsw-alias-label-primary); white-space: pre-wrap; overflow-wrap: anywhere; }
.dsc-priority { flex: none; padding: 0 6px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-xs); color: var(--dsw-alias-label-caption); font-size: 12px; white-space: nowrap; }
.dsc-fields { margin: 8px 0 0; }
.dsc-field { display: grid; grid-template-columns: 7.5em minmax(0, 1fr); gap: 12px; }
.dsc-field + .dsc-field { margin-top: 4px; }
.dsc-field dt { color: var(--dsw-alias-label-caption); }
.dsc-field dd { margin: 0; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
.dsc-promptWrap { margin-top: 10px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-1); }
.dsc-promptHead { display: flex; align-items: center; gap: 8px; padding: 6px 10px; }
.dsc-promptLabel { flex: 1; color: var(--dsw-alias-label-caption); font-size: 12px; }
.dsc-copy { flex: none; padding: 2px 8px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-xs); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; cursor: pointer; }
.dsc-copy:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dsc-copy:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dsc-copy[data-copied='true'] { color: var(--dsw-alias-state-success-primary); }
.dsc-prompt { margin: 0; padding: 0 10px 10px; color: var(--dsw-alias-label-primary); font: var(--dsw-font-markdown-code-block-small); white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.dsc-empty { padding: 10px 14px; color: var(--dsw-alias-label-tertiary); white-space: pre-wrap; overflow-wrap: anywhere; }
`;

    /** Raw JSON arguments of the recorded call, or null when they are unavailable. */
    function argsRawOf(phase, block) {
      if (!block) return null;
      if (phase === 'start') return typeof block.argsRaw === 'string' ? block.argsRaw : null;
      if (phase === 'result') {
        const call = block.call;
        return call && typeof call.argsRaw === 'string' ? call.argsRaw : null;
      }
      return null;
    }

    /** Read one recommendation field as plain text; anything else becomes an empty string. */
    function textOf(value) {
      if (typeof value === 'string') return value;
      if (typeof value === 'number' || typeof value === 'boolean') return String(value);
      return '';
    }

    /** Read the priority as displayed text (the plugin rounds it to one decimal). */
    function priorityOf(value) {
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
      if (typeof value === 'string' && value.trim() !== '') return value.trim();
      return '';
    }

    /**
     * Parse the recorded arguments into the list of recommendations.
     * Malformed or partial JSON yields an empty list instead of throwing.
     * @param {string|null} raw - recorded argument JSON.
     * @returns {Array<{intro: string, prompt: string, reason: string, gain: string, cost: string, priority: string}>} recommendations
     */
    function readItems(raw) {
      if (!raw) return [];
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return [];
      }
      if (!parsed || typeof parsed !== 'object') return [];
      const list = Array.isArray(parsed) ? parsed : parsed.items;
      if (!Array.isArray(list)) return [];
      const items = [];
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        items.push({
          intro: textOf(entry.intro),
          prompt: textOf(entry.prompt),
          reason: textOf(entry.reason),
          gain: textOf(entry.gain),
          cost: textOf(entry.cost),
          priority: priorityOf(entry.priority),
        });
      }
      return items;
    }

    /** One labeled field of a recommendation. */
    function Field({ label, value }) {
      return h('div', { className: 'dsc-field' },
        h('dt', null, label),
        h('dd', null, value));
    }

    /** Copy one recommendation prompt into the clipboard. */
    function CopyButton({ text }) {
      const [copied, setCopied] = useState(false);
      const timer = useRef(null);

      useEffect(() => () => {
        if (timer.current !== null) clearTimeout(timer.current);
      }, []);

      const copy = () => {
        const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
        if (!clipboard || typeof clipboard.writeText !== 'function') return;
        clipboard.writeText(text).then(() => {
          setCopied(true);
          if (timer.current !== null) clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            timer.current = null;
            setCopied(false);
          }, COPY_FEEDBACK_MS);
        }, () => { /* clipboard refused the write: keep the button silent */ });
      };

      return h('button', {
        type: 'button',
        className: 'dsc-copy',
        'data-copied': copied ? 'true' : 'false',
        onClick: copy,
      }, copied ? 'Скопировано' : 'Копировать');
    }

    /** One recommendation card: all six fields, none of them clipped. */
    function Suggestion({ item }) {
      return h('li', { className: 'dsc-item' },
        h('div', { className: 'dsc-itemHead' },
          h('span', { className: 'dsc-intro' }, item.intro),
          item.priority !== '' ? h('span', { className: 'dsc-priority' }, `Приоритет ${item.priority}`) : null),
        h('dl', { className: 'dsc-fields' },
          h(Field, { label: 'Почему сейчас', value: item.reason }),
          h(Field, { label: 'Что даёт', value: item.gain }),
          h(Field, { label: 'Чем платим', value: item.cost })),
        h('div', { className: 'dsc-promptWrap' },
          h('div', { className: 'dsc-promptHead' },
            h('span', { className: 'dsc-promptLabel' }, 'Текст запроса (prompt)'),
            h(CopyButton, { text: item.prompt })),
          h('pre', { className: 'dsc-prompt' }, item.prompt)));
    }

    /**
     * The keyed tool view for `suggest_next_steps`.
     * @param {object} props - tool owner props (phase, block, useDisclosure, toolName).
     * @returns {object} React element
     */
    function SuggestCard(props) {
      const { phase, block, useDisclosure, toolName } = props;
      const { expanded, toggle } = useDisclosure();
      const items = useMemo(() => readItems(argsRawOf(phase, block)), [phase, block]);
      const name = typeof toolName === 'string' && toolName !== '' ? toolName : TOOL_KEY;

      const onKeyDown = (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        toggle();
      };

      return h('div', { className: 'dsc-root' },
        h('style', null, CSS),
        h('div', {
          className: 'dsc-head',
          role: 'button',
          tabIndex: 0,
          'aria-expanded': expanded ? 'true' : 'false',
          onClick: toggle,
          onKeyDown,
        },
          h('span', { className: 'dsc-chevron', 'data-open': expanded ? 'true' : 'false', 'aria-hidden': 'true' }),
          h('span', { className: 'dsc-title' }, name),
          h('span', { className: 'dsc-count' }, items.length > 0 ? `· ${items.length}` : '')),
        expanded
          ? h('div', { className: 'dsc-body' },
            items.length > 0
              ? h('ol', { className: 'dsc-list' }, items.map((item, index) => h(Suggestion, { key: index, item })))
              : h('div', { className: 'dsc-empty' },
                phase === 'preparing'
                  ? 'Подбираю следующие шаги… аргументы вызова ещё не получены.'
                  : 'Аргументы вызова недоступны: не удалось прочитать поле items из записанного вызова.'))
          : null);
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('tool.call.toolview', () =>
          ctx.slots.register({
            name: 'tool.call.toolview',
            key: TOOL_KEY,
            priority: -1,
          }, SuggestCard));
      },
    };
  },
});

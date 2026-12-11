# Token Coverage Audit Report — Skin Center Redesign (#506)

> A one-off survey snapshot (2026-08-18, worktree /tmp/dsh-web-ui-skin-center, branch
> feat/skin-center-redesign). Counting rules: a unique token name is matched exactly with
> `--dsw-[a-z0-9-]+`; references are counted exactly by the full name `var(--dsw-x`; definitions are
> counted exactly by `--dsw-x:`.

## 1. Where the Authoritative Official --dsw-* Token Definitions Live, and the Total

The authoritative source is the official NPM package **@deepseek-ai/dsh-client-ui-theme@0.1.0-rc.7**:

| File | Unique definitions | Definition occurrences | Explanation |
| --- | ---: | ---: | --- |
| lib/styles/design-platform.css | 162 | 324 | Each token appears once in body (light) and once in body[data-ds-dark-theme] (dark) |
| lib/styles/gradient-shadow-text.css | 187 | 189 | Gradient/shadow/mask plus all the font-markdown and font-* typography tokens |
| lib/styles/base.css | 1 | 1 | --dsw-font-family |
| **Total (unique tokens)** | **350** | **514** | The three files do not overlap each other |

- Counted from the build output on this machine: 351 = the theme package's 350 + the component-local --dsw-hovercard-bg.
- Among all the official @deepseek-ai/* packages, only dsh-client-ui-theme defines tokens; the other packages use 101 unique tokens in total.
- The official package itself has 2 "used but not defined" tokens: --dsw-alias-line-secondary, --dsw-alias-separator-primary (referenced by the conversation client inline CSS).
- **The actual total of official tokens = 350**; the earlier "about 564" figure does not match reality (514 is the number of definition occurrences including both the light and the dark copy).

## 2. Token Groups (350 unique tokens)

| Group | Count | Breakdown |
| --- | ---: | --- |
| font | 181 | font-markdown: 102; font-xxxs/xxs/xs/s/base 12 each; font-xl/m/l 6 each; font-family: 1 |
| alias | 78 | alias-button: 15; alias-bg: 13; alias-state: 11; alias-label: 9; alias-markdown: 8; alias-border: 7; alias-interactive: 5; alias-scrollbar: 4; alias-brand: 4; alias-tooltip/toast 1 each |
| static | 73 | static-neutral: 35; static-blue: 12; static-deepseek: 11; static-red: 6; static-amber: 5; static-green: 4 |
| specific | 11 | specific-sidebar: 4; specific-bubble: 2; specific-tip/selector/menu/login/input 1 each |
| shadow | 4 | shadow-lv1: 2, lv2: 1, lv3: 1 |
| linear | 2 | linear-gradient-think, linear-think-select |
| mask | 1 | mask-blur |

Three semantic layers: static-* is the raw color scale; alias-* is the semantic layer (the main reskin battlefield); font-* is mostly the fine-grained markdown/shiki typography tokens.

## 3. Token References of the Feature Plugins plus the Skin Center

744 var(--dsw-*) references in total, 52 unique tokens.

| Package | var() reference count |
| --- | ---: |
| dsh-task-board | 159 |
| dsh-ssh | 116 |
| dsh-remote-web-ui | 116 |
| dsh-git-graph | 94 |
| dsh-community-plugins | 87 |
| skin-center | 82 |
| dsh-aionui-panel | 45 |
| dsh-pet | 43 |
| dsh-web-ui-settings | 2 |

The official-definition gaps among the 52 tokens the plugins reference (!) are in section 5a. dsh-git-graph rebinds 9 alias tokens in its own module.css local classes (a local override in component scope, a legitimate use).

## 4. Token Remapping and Usage of 11 Skins

| Skin | Remapped tokens (unique) | Remap occurrences | var() reference count | var() unique tokens |
| --- | ---: | ---: | ---: | ---: |
| blue-fantasy | 161 | 334 | 13 | 8 |
| dragon-heir | 161 | 334 | 10 | 6 |
| harbor | 80 | 160 | 2 | 1 |
| maid-atelier | 39 | 252 | 6 | 4 |
| matrix | 156 | 156 | 0 | 0 |
| miku | 162 | 331 | 17 | 7 |
| minecraft | 145 | 145 | 11 | 4 |
| trading | 154 | 307 | 11 | 8 |
| whale-mom | 167 | 269 | 107 | 33 |
| whale-song | 161 | 334 | 14 | 8 |
| xp | 154 | 319 | 11 | 4 |
| Union | 181 (162 exist officially, 19 do not) | 2541 | 202 | 46 |

## 5. Cross-Analysis

### 5a. Hallucinated Tokens (used/defined but not present officially)

The 19 non-official tokens defined by the skins fall into three categories:

1. Skin Center extension hooks (intentional, but they occupy the official namespace): --dsw-skin-scrim, --dsw-skin-sidebar-alpha, --dsw-skin-sidebar-rgb, --dsw-skin-text-mid, --dsw-skin-text-strong, --dsw-skin-bubble-v2/v3/v4 (whale-mom).
2. Shadow aliases that patch the official ones: --dsw-alias-tooltip-fg (defined by 8 skins); --dsw-alias-line-secondary, --dsw-alias-separator-primary (the official conversation itself uses them too); --dsw-alias-label-quaternary, --dsw-alias-state-business-subtle, --dsw-alias-state-warning-primary (consumed by nobody).
3. Dead definitions: --dsw-static-neutral-75/750/875/950 (matrix), --dsw-static-neutral-bluish-250 (4 skins), zero consumption, should be cleaned up.

The 6 non-official tokens the plugins reference (more serious, since the plugins purely consume them):

| token | References | Distribution | fallback | Severity |
| --- | ---: | --- | --- | --- |
| --dsw-alias-label-error | 25 | task-board / pet / remote-web-ui / community-plugins / aionui-panel | none | High: the red semantics of the error text are completely lost, a real bug |
| --dsw-alias-separator-primary | 4 | task-board / ssh | none | High |
| --dsw-alias-link-primary | 3 | community-plugins | present | Low |
| --dsw-alias-text-danger | 1 | remote-web-ui | present (semantically wrong) | Medium |
| --dsw-font-mono | 1 | remote-web-ui | present | Low |
| --dsw-alias-state-danger | 1 | skin-center | present (a hardcoded #c53030, which breaks reskinning) | Medium |

### 5b. Heavily Referenced by Plugins but Rarely Remapped by Skins (the risk of a reskin coverage gap)

- High: --dsw-alias-label-error (25 references / 0 skin overrides); --dsw-alias-separator-primary (4 / 2).
- Medium: the shadow group (--dsw-shadow-lv3 5 references 0 overrides; lv1/lv2 almost no overrides); --dsw-mask-blur (1 / 0).
- Low: --dsw-font-family (2 / 5); --dsw-font-markdown-code-block-small (2 / 0).

Good news: 77 of the 78 official alias tokens are remapped by >= 1 skin; 28 are remapped by all 11 skins; every one of the plugins' Top-20 references except the hallucinated ones is covered by 10-11 skins.

### 5c. L1 Stable Token Allowlist v1 Proposal (84 tokens = 81 existing official + 3 to be added)

Selection criteria: (i) remapped by >= 8 skins, or (ii) consumed by a plugin/skin-center, or (iii) a coverage gap from 5b. It excludes the static raw materials and the 181 fine-grained font tokens (only font-family and font-markdown-code-block-small are kept).

- Text/brand (10): label-primary, label-primary-foreground, label-primary-inverted, label-primary-dimmed, label-secondary, label-tertiary, label-dimmed, label-caption, brand-primary, brand-text (all carry the --dsw-alias- prefix, the prefix is omitted below as well)
- Background/layering/mask (10): bg-base, bg-layer-1/2/3, bg-overlay, bg-module-platform, bg-mask-1/2, bg-skeleton, --dsw-mask-blur
- Border/separator (5): border-l1/l2/l3/l4, border-l2-darkmode-thin
- Interaction states (5): interactive-bg-hover, interactive-bg-hover-solid, interactive-bg-hover-danger, interactive-bg-hover-accent, interactive-bg-active
- Status colors (9 + 3 to be added): state-error-primary/secondary, state-warn-primary/secondary, state-success-primary/secondary/tertiary, state-business-primary/tertiary; to be added: label-error, separator-primary, line-secondary
- Buttons (12): button-primary-fill/hover/dimmed, button-info-fill/hover, button-tool-bar-fill, button-contrast-fill, button-floating-fill/hover, button-elevated-fill, button-ghost-active-fill/hover
- Markdown semantics (8): markdown-code-block, markdown-code-block-banner, markdown-inline-code, markdown-tag, markdown-citation, markdown-placeholder, --dsw-font-markdown-code-block-small, --dsw-font-family
- Overlay/feedback (6 + 1 to be added): toast-bg, tooltip-bg, tooltip-fg to be added, --dsw-shadow-lv1/lv1-blur/lv2/lv3
- Scrollbar (4): scrollbar-bg-l1/l2, scrollbar-hover-l1/l2
- Official shell specifics (11): specific-sidebar-fill, specific-sidebar-nav-item-hover/active/active-accent, specific-input-major, specific-login-input, specific-menu, specific-selector, specific-tip, specific-bubble, specific-bubble-highlight

## 6. Recommended Handling During Implementation

1. P0 — The official side adds --dsw-alias-label-error: there are 25 fallback-less references in 5 plugins in the repo, so the error text renders as an error on the live site; the in-repo interim solution is to batch-change them to var(--dsw-alias-state-error-primary).
2. P0 — The official side adds --dsw-alias-separator-primary and --dsw-alias-line-secondary (referenced by the official conversation itself, an upstream bug).
3. P1 — The official side adds --dsw-alias-tooltip-fg (privately defined by 8 skins, a de-facto standard, to be taken over into the alias layer).
4. P1 — Unify the danger/error semantics: converge state-danger / text-danger with state-error-primary, and drop the hardcoded fallbacks.
5. P2 — The official side adds --dsw-alias-link-primary and --dsw-font-mono.
6. P2 — Clean up the dead static definitions (the private color scales of matrix / four skins, deleted outright since nothing consumes them).
7. Autonomous inside the repo: the Skin Center extension hooks and whale-mom's internal variables (12 --dsw-skin-* ones) switch to a non-official prefix (such as --dsh-skin-*); the shadow group is folded into the skin scaffold's default remapping placeholder.
8. Correction of a belief: the official token total is 350; the "564" figure is corrected.

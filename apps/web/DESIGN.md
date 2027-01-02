---
name: K LEAGUE Replay Lab
description: Broadcast-grade light-ground review studio paired with a dark video inspection stage for evidence-first K League officiating analysis.
colors:
  kleague-navy: "#15203d"
  broadcast-blue: "#0c36d7"
  action-blue: "#2563eb"
  interactive-blue: "#1d4ed8"
  focus-blue: "#4f7df3"
  soft-blue-wash: "#eef4ff"
  signal-crimson: "#e64957"
  pitch-green: "#1d7a42"
  pitch-green-ink: "#166534"
  pitch-green-soft: "#effaf1"
  studio-canvas: "#f6f8fc"
  workspace-bg: "#f3f6fb"
  archive-wash: "#eaf1ff"
  card-surface: "#ffffff"
  surface-subtle: "#f8fafc"
  line-default: "#e2e7ef"
  line-subtle: "#e2e8f0"
  line-strong: "#cbd5e1"
  ink-primary: "#0f172a"
  ink-body: "#1e293b"
  ink-secondary: "#334155"
  ink-muted: "#475569"
  muted-slate: "#526077"
  ink-subtle: "#64748b"
  player-stage: "#0b152a"
  player-deep: "#071126"
  player-control: "#1e293b"
  player-ink: "#f8fafc"
  player-muted: "#cbd5e1"
  player-focus-amber: "#fbbf24"
  player-whistle-sky: "#60a5fa"
  tone-info-bg: "#eff6ff"
  tone-safe-bg: "#f0fdf4"
  tone-safe-ink: "#15803d"
  tone-safe-border: "#bbf7d0"
  tone-warn-bg: "#fffbeb"
  tone-warn-ink: "#92400e"
  tone-warn-border: "#fcd34d"
  tone-danger-bg: "#fff1f2"
  tone-danger-ink: "#be123c"
  tone-danger-border: "#fecdd3"
typography:
  display:
    fontFamily: "Pretendard, Pretendard Fallback, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.25rem, 5vw, 4.25rem)"
    fontWeight: 800
    lineHeight: 1.12
    letterSpacing: "-0.03em"
  page-title:
    fontFamily: "Pretendard, Pretendard Fallback, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.875rem, 3.6vw, 2.75rem)"
    fontWeight: 800
    lineHeight: 1.12
    letterSpacing: "-0.03em"
  section-heading:
    fontFamily: "Pretendard, Pretendard Fallback, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.5rem, 2.6vw, 2.25rem)"
    fontWeight: 800
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  heading:
    fontFamily: "Pretendard, Pretendard Fallback, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  subhead:
    fontFamily: "Pretendard, Pretendard Fallback, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Pretendard, Pretendard Fallback, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.65
    letterSpacing: "0em"
  ui:
    fontFamily: "Pretendard, Pretendard Fallback, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: "-0.01em"
  meta:
    fontFamily: "Pretendard, Pretendard Fallback, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0em"
  caption:
    fontFamily: "Pretendard, Pretendard Fallback, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0em"
rounded:
  xs: "6px"
  sm: "8px"
  md: "10px"
  lg: "12px"
  card: "16px"
  panel: "18px"
  modal: "20px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  base: "16px"
  lg: "20px"
  xl: "24px"
  2xl: "32px"
  page-gutter: "20px"
components:
  button-primary:
    backgroundColor: "{colors.ink-primary}"
    textColor: "{colors.card-surface}"
    typography: "{typography.ui}"
    rounded: "11px"
    padding: "0 16px"
    height: "38px"
  button-primary-hover:
    backgroundColor: "{colors.ink-body}"
    textColor: "{colors.card-surface}"
  button-action:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.card-surface}"
    typography: "{typography.meta}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "36px"
  button-action-hover:
    backgroundColor: "{colors.interactive-blue}"
    textColor: "{colors.card-surface}"
  button-upload:
    backgroundColor: "{colors.pitch-green}"
    textColor: "{colors.card-surface}"
    typography: "{typography.ui}"
    rounded: "7px"
    padding: "0 18px"
    height: "47px"
  button-secondary:
    backgroundColor: "{colors.card-surface}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.ui}"
    rounded: "11px"
    padding: "0 16px"
    height: "38px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink-primary}"
  status-chip-info:
    backgroundColor: "{colors.tone-info-bg}"
    textColor: "{colors.interactive-blue}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  status-chip-safe:
    backgroundColor: "{colors.tone-safe-bg}"
    textColor: "{colors.tone-safe-ink}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  status-chip-warn:
    backgroundColor: "{colors.tone-warn-bg}"
    textColor: "{colors.tone-warn-ink}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  status-chip-danger:
    backgroundColor: "{colors.tone-danger-bg}"
    textColor: "{colors.tone-danger-ink}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  timeline-pill:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
    height: "26px"
  timeline-pill-active:
    backgroundColor: "{colors.ink-primary}"
    textColor: "{colors.card-surface}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
    height: "26px"
  review-card:
    backgroundColor: "{colors.card-surface}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.card}"
    padding: "12px 14px"
  upload-dropzone:
    backgroundColor: "{colors.card-surface}"
    textColor: "{colors.kleague-navy}"
    rounded: "11px"
    padding: "22px"
    height: "220px"
  player-stage:
    backgroundColor: "{colors.player-stage}"
    textColor: "{colors.player-ink}"
    rounded: "{rounded.panel}"
---

# Design System: K LEAGUE Replay Lab

## Overview

**Creative North Star: "Broadcast Studio Ledger (중계석 판독 원장)"**

K LEAGUE Replay Lab (`K리그 판정 보조`) pairs the optical focus of a live broadcast replay booth with the calm authority of an official officiating ledger. Analytical surfaces sit on a bright, low-glare studio ground (`#f3f6fb` / `#f6f8fc`) with crisp white inspection cards (`#ffffff`) so fans can read IFAB 경기규칙 (Laws of the Game) clauses, K리그 대회요강 notes, and verification limits for long stretches without fatigue. The video replay viewport alone drops into a deep navy-black stage (`#0b152a`), anchoring attention on the footage without letting dark chrome overwhelm the surrounding text.

Every visual decision serves boundary honesty and zero-config speed. Automatic detections, raw change candidates, and confirmed rule evaluations each carry distinct tonal and structural cues so viewers never mistake an observation for a foul verdict or a VAR scope check for a full disciplinary ruling. We intentionally reject neon sports-betting palettes, decorative confidence gauges, automatic dark-mode inversion, and inline-style shortcuts that scatter visual tokens away from co-located stylesheets.

**Key Characteristics:**
- **Single Light-Ground Broadcast Studio:** Bright neutral workspace (`#f3f6fb`, `#f6f8fc`) and white cards (`#ffffff`) frame a dedicated dark broadcast player stage (`#0b152a`), with no automatic dark-mode inversion (`color-scheme: light`).
- **Evidence-First Typography:** Self-hosted Pretendard with Korean word-break preservation (`word-break: keep-all`), tabular numerals for timestamps and clause references, and strict line measures (`68ch` max) on regulatory prose.
- **Boundary-Honest Semantics:** Four muted status tones (info, safe, warn, danger) distinguish completed rule assessments, clean play, review-needed observations, and sanction/foul findings without loud alarm styling.
- **Strict 1:1 Co-location:** Every TSX component and view pairs with its own `style.css` in the same folder with zero inline `style={{...}}` props, consuming shared semantic custom properties from `apps/web/src/styles/index.css`.

## Colors

A disciplined K League navy-and-blue editorial palette on crisp cool-neutral light grounds, punctuated by pitch green for upload actions, signal crimson sparingly for brand marks and emphasis, and a dark navy stage strictly reserved for video playback.

### Primary & Brand
- **K League Navy** (`#15203d`, `--navy`): Primary display headings, body copy on legacy/archive/landing pages, and high-contrast solid CTAs (`archive-primary-cta`).
- **Broadcast Blue** (`#0c36d7`, `--blue`): Active archive topics, focus outlines on light surfaces, modal primary CTA, and clause citation accents.
- **Action Blue** (`#2563eb`, `--brand-blue-strong`): Studio step progression (`nav-next-btn`), active playback speed buttons, and progress bar fill.
- **Interactive Blue** (`#1d4ed8`, `--brand-blue`): Hover state for action blue, focus-visible ring across the result studio, inline disclosure triggers, and completed-review badges.
- **Focus Blue** (`#4f7df3`, `--brand-blue-focus`): Selected scene-rail item border (`aria-current="true"`).
- **Soft Blue Wash** (`#eef4ff`, `--soft-blue`): Active navigation chips, selected rail item fills, archive diff banners, and rule edition callouts.
- **Signal Crimson** (`#e64957`, `--accent`): Hero emphasis span, 28px modal heading rule accent, and numbered help cards; never used for normal body text.
- **Pitch Green** (`#1d7a42`, `--green`): Dedicated upload action button (`primary-action`), upload icon frame, file-button border, and upload progress fill.
- **Pitch Green Ink** (`#166534`, `--brand-green-ink`): High-contrast text inside secondary upload buttons and safe archive tags.
- **Pitch Green Soft** (`#effaf1`, `--brand-green-soft`): Hover/focus fill for the upload file-picker button.

### Neutral Ground, Surface, Ink & Border
- **Studio Canvas** (`#f6f8fc`): Document root background and modal sheet interior.
- **Workspace Ground** (`#f3f6fb`, `--page-bg`): Result studio outer shell behind sticky sidebars and cards.
- **Archive Wash** (`#eaf1ff`): Soft cool-blue ground for `/analyze` and `/archive` pages.
- **Card Surface** (`#ffffff`, `--surface`): Elevated white cards, sticky sidebar rails, modal headers/footers, and input fields.
- **Subtle Surface** (`#f8fafc`, `--surface-subtle`): Nested inspection steps, resting timeline pills, and secondary button hover fills.
- **Default Line** (`#e2e7ef`, `--line`): Hairline dividers inside modals, archive checkpoints, and assist panels.
- **Subtle Line** (`#e2e8f0`, `--line-subtle`): Studio card outlines, step borders, and topbar separators.
- **Strong Line** (`#cbd5e1`, `--line-strong`): Secondary button hover borders, vertical topbar dividers, and clause link chip outlines.
- **Primary Ink** (`#0f172a`, `--ink`): High-contrast headings, active timeline pill background, and primary dark studio buttons.
- **Body Ink** (`#1e293b`, `--ink-body`): Primary dark button hover fill and dense studio prose.
- **Secondary Ink** (`#334155`, `--ink-secondary`): Step explanations and secondary active pill states.
- **Muted Ink** (`#475569`, `--ink-muted`): Card descriptions, resting timeline pill labels, and disclaimers inside the result studio.
- **Muted Slate** (`#526077`, `--muted`): Supporting copy across landing, upload, and archive surfaces.
- **Subtle Ink** (`#64748b`, `--ink-subtle`): Rail counters, timestamps metadata, and disabled button text.

### Broadcast Player Stage (Dark Chrome)
- **Player Stage** (`#0b152a`, `--player-bg`): Video stage background, clip sync strip, and playback control bar.
- **Player Deep** (`#071126`, `--player-deep`): Video letterbox surface inside upload previews (with `#070e1d` in result stage media boxes).
- **Player Control** (`#1e293b`, `--player-control`): Translucent dark control buttons (frame step, jump, speed) layered over the player bar.
- **Player Ink** (`#f8fafc`, `--player-ink`): High-contrast text and error messages inside the dark viewport.
- **Player Muted** (`#cbd5e1`, `--player-muted`): Secondary timestamps and relative marker labels on dark chrome.
- **Player Focus Amber** (`#fbbf24`, `--player-focus-dot`): Timeline marker and jump dot for the key review moment (`쟁점 시점`).
- **Player Whistle Sky** (`#60a5fa`, `--player-whistle-dot`): Timeline marker and jump dot for detected whistle audio events (`휘슬 시점`).

### Semantic Status Tones
- **Info** (`#eff6ff` bg / `#1d4ed8` ink / `#bfdbfe` border): Completed rule evaluations (`규정 평가 완료`) and neutral reference indicators.
- **Safe** (`#f0fdf4` bg / `#15803d` ink / `#bbf7d0` border): Confirmed clean play, non-foul outcomes, and matching rule checks.
- **Warn** (`#fffbeb` bg / `#92400e` ink / `#fcd34d` border): Review-only banners, unassessed observations, and rule-condition steps requiring human inspection.
- **Danger** (`#fff1f2` bg / `#be123c` ink / `#fecdd3` border): Foul findings, sanction indicators, and mismatch warnings.

### Named Rules

**The Single Light-Ground Rule.** Set `color-scheme: light` on `:root` and keep every analytical reading surface on a bright neutral ground (`#f3f6fb`, `#f6f8fc`, or `#eaf1ff`) with white cards (`#ffffff`). Reserve dark backgrounds strictly for full-bleed hero imagery (`#06105d`), the site footer (`#11131b`), and the video player stage (`#0b152a`) so broadcast clarity and WCAG AA contrast (`4.5:1` minimum for normal text) never degrade under OS dark-mode inversion.

**The Dark-Stage Containment Rule.** Confine `#0b152a` and `--player-*` tokens inside `.scene-stage` and video preview frames. Never bleed dark player chrome into sibling inspector cards, sidebars, or rule panels.

**The Action Color Separation Rule.** Reserve Pitch Green (`#1d7a42`) exclusively for video upload intake and confirmation actions, Action Blue (`#2563eb` / `#1d4ed8`) for scene navigation and rule inspection links, and Primary Ink (`#0f172a`) for top-level studio actions and active timeline filters.

## Typography

**Display & UI Font:** `Pretendard` (self-hosted `.woff2` subsets, weights 400–800) with metric-adjusted `"Pretendard Fallback"` (`Apple SD Gothic Neo`, `Malgun Gothic`, `Arial`) and Korean system fallbacks (`Noto Sans KR`, `ui-sans-serif`, `sans-serif`). One unified grotesque family maintains crisp legibility across dense Hangul legal clauses, English IFAB citations, and small tabular timecodes.

### Hierarchy
- **Display** (800, `clamp(2.25rem, 5vw, 4.25rem)`, line-height `1.12`, tracking `-0.03em`): Landing hero headline on dark stadium imagery (`/`).
- **Page Title** (800, `clamp(1.875rem, 3.6vw, 2.75rem)`, line-height `1.12`, tracking `-0.03em`): Primary titles on `/analyze` and `/archive`.
- **Section Heading** (800, `clamp(1.5rem, 2.6vw, 2.25rem)`, line-height `1.3`, tracking `-0.02em`): Major content sections and archive topic headers.
- **Heading** (700, `1.25rem` / `20px`, line-height `1.3`, tracking `-0.02em`): Module cards, wait-state headers, and search result headings.
- **Subhead** (700, `1rem` / `16px`, line-height `1.4`, tracking `-0.01em`): Checkpoint conditions, service grid items, and result topbar titles.
- **Body** (400, `0.9375rem` / `15px`, line-height `1.65`, max measure `68ch`): Korean narrative prose, rule explanations, and archive summaries.
- **UI** (600, `0.875rem` / `14px`, line-height `1.5`, tracking `-0.01em`): Buttons, search inputs, modal body copy, and inline citation clauses.
- **Meta** (600, `0.8125rem` / `13px`, line-height `1.4`): Navigation links, status lines, clause reference chips, and card subtitles.
- **Caption** (600, `0.75rem` / `12px`, line-height `1.4`): Status chips, timeline pills, disclaimers, and helper text. Compact studio micro-badges drop down to `10.5px–11.8px` only inside dense inspector lists where tabular spacing keeps them legible.

### Named Rules

**The Korean Readability Rule.** Keep `word-break: keep-all` and `overflow-wrap: break-word` on `body` so Hangul wraps cleanly at word boundaries (어절 단위), while switching `:lang(en)` blocks back to `word-break: normal` so English IFAB excerpts never push cards wider than their container.

**The Tabular Timecode Rule.** Apply `font-variant-numeric: tabular-nums` to all timestamps, clip counters, checkpoint numbers, scene indices, playback speeds, and clause codes so numbers never jitter when scrubbing frames or filtering timelines.

## Layout

Fluid, max-width-capped studio layouts transition smoothly from wide three-column video inspection down to single-column mobile reading with the player pinned first.

- **Container Caps:** Result studio uses `min(1440px, calc(100% - 28px))` (`24px` total gutter on mobile below `760px`). Landing header matches `min(100%, 1440px)`. Archive, Upload, and Footer center at `1180px` (`calc(100% - 40px)` on desktop, `calc(100% - 32px)` below `700px`).
- **Result Studio Grid (`.gallery-layout`):**
  - Desktop (`> 1180px`): 3 columns — sticky scene rail (`264px`), sticky dark video stage (`minmax(0, 1fr)`), scrollable inspector column (`432px`), `14px` gap.
  - Tablet (`≤ 1180px`): 2 columns — scene rail (`248px`) + video stage (`minmax(0, 1fr)`), with inspector spanning full width (`1 / -1`) underneath and sticky positioning disabled.
  - Mobile (`≤ 820px`): Single column — video stage reordered first (`order: -1`), scene rail becomes a horizontal snap-scroll strip (`flex: 0 0 220px`, `scroll-snap-type: x proximity`).
- **Archive Layout (`.archive-layout`):** `280px` sticky left rail + `minmax(0, 1fr)` white document sheet (`32px` gap); collapses to single column below `960px` with a sticky 2-column topic grid.
- **Upload Section (`.upload-section`):** Asymmetric split `minmax(260px, 0.75fr)` intro + `minmax(0, 1.25fr)` upload module (`38px` gap); stacks below `980px`.
- **Breakpoints:** `1180px` (studio 3-col → 2-col), `980px` (landing/upload/header wrap), `960px` (archive rail collapse), `860px` (embedded assist panel collapse), `820px` (studio mobile reorder), `760px` (result topbar compact), `700px` (global mobile spacing & touch floor), `600px` (rule panel compact), `560px` (assist topic grid 2-col).
- **Spacing Rhythm:** Built on a crisp `4px` base cadence (`4`, `8`, `12`, `16`, `20`, `24`, `32px`), with tighter `6px–10px` internal card gaps inside the result inspector and generous `24px–32px` padding on archive and upload sheets.
- **Touch Target Floor:** Under `(pointer: coarse)` or mobile breakpoints (`≤ 820px` in studio, `≤ 700px` in header/archive, `≤ 760px` in result topbar), every interactive button, pill, summary toggle, and link expands to `min-height: 44px`.

## Elevation & Depth

Subtle architectural layering: crisp `1px` slate borders define nearly every card, reinforced by ultra-soft navy-tinted ambient shadows instead of heavy drop shadows or glowing highlights.

### Shadow Vocabulary
- **Card Ambient (`studio-card`):** `0 4px 18px rgba(15, 23, 42, 0.04)` — white sidebars, inspector cards, rule panels, and empty states.
- **Inspector Footer (`footer-lift`):** `0 4px 16px rgba(15, 23, 42, 0.04)` — sticky bottom prev/next step strip inside the result studio.
- **Document Sheet (`sheet-low`):** `0 8px 28px rgba(21, 32, 61, 0.06)` (and `rgba(15, 23, 42, 0.05)` on state/wait cards) — archive reading panel, search results, and loading cards.
- **Scrolled Header (`header-float`):** `0 8px 24px rgba(6, 16, 93, 0.08)` paired with `backdrop-filter: blur(10px)` — fixed light header after scrolling past the hero.
- **Player Stage (`stage-depth`):** `0 12px 30px rgba(15, 23, 42, 0.12)` — dark broadcast video viewport, giving it slightly stronger grounding against the light studio canvas.
- **Upload Module (`module-float`):** `0 16px 40px rgba(31, 62, 123, 0.1)` — main intake drop-zone card on `/analyze`.
- **Modal Sheet (`modal-high`):** `0 28px 72px rgba(4, 12, 42, 0.34)` over a `rgba(7, 15, 42, 0.64)` blurred backdrop (`blur(8px)`).
- **Focus Rings:** Light-surface interactive elements use crisp `2px solid #1d4ed8` (or `var(--blue)` `#0c36d7`) with `2px` offset; upload green CTA uses `3px solid #dff2e3`; dark player controls use `2px solid #93c5fd`; hero CTA uses `0 0 0 3px rgba(255, 255, 255, 0.42)`.

### Named Rules

**The Border-First Layering Rule.** Pair every white card on `#f3f6fb` or `#f6f8fc` with a `1px solid #e2e8f0` (or `#dde5f0`) hairline border before adding soft ambient shadow (`≤ 0.06` alpha). Never rely on heavy shadows to separate analytical panels.

## Shapes

Controlled, modern geometric radii that scale proportionally with container size—from sharp inner micro-tags up to generous rounded shells and full pills for status metadata.

- **`6px` (`xs`):** Small code/tag chips, brand focus wrappers, and inline clause badges (`primary-action` and `.file-button` step up slightly to `7px`).
- **`8px` (`sm`):** Player control buttons, segmented frame-step groups, outcome rows, and archive utility buttons.
- **`10px` (`md`):** Step inspection cards (`.studio-step-item`), disclosure boxes, modal close button, diff banners, and prev/next navigation buttons.
- **`12px` (`lg`):** Upload drop zone (`.file-picker`), search inputs, archive topic cards, scene rail items, and topbar action buttons (`.result-primary-btn`, `.result-secondary-btn` use `11px`).
- **`16px` (`card`):** Sticky scene sidebar, studio inspector cards, and archive document sheets.
- **`18px` (`panel`):** Dark video player stage (`.scene-stage`), rule panels, assist panels, modals, and result state cards.
- **`20px` (`modal`):** Enriching/analysis progress waiting card (`.enriching-wait`).
- **`999px` (`pill`):** Status chips, timeline filter pills, rail status badges, hero/modal/archive CTAs, and header back/current pills.

## Components

Every component is built as a dedicated TSX file paired 1:1 with its own co-located `style.css` using semantic custom properties—zero inline styles.

### Buttons
- **Primary Studio Button (`button-primary`):** Dark grounded action for high-priority studio navigation (e.g., new upload). Height `38px` (`44px` mobile), padding `0 16px`, `11px–12px` radius, `#0f172a` fill, `#ffffff` text, hovering to `#1e293b`.
- **Action Step Button (`button-action`):** Forward scene traversal (`nav-next-btn`). Height `36px` (`44px` mobile), padding `0 14px`, `10px` radius, `#2563eb` fill, `#ffffff` text, hovering to `#1d4ed8`. Disabled state switches to `#e2e8f0` fill and `#64748b` text (`opacity: 1`).
- **Upload Primary Button (`button-upload`):** Dedicated video intake trigger (`primary-action`). Full width, height `47px`, `7px` radius, `#1d7a42` fill, `#ffffff` text, brightness `0.95` hover with `3px solid #dff2e3` ring. Disabled busy state uses `#64748b` with `cursor: wait`.
- **Secondary Button (`button-secondary`):** Outlined neutral control (`result-secondary-btn`, `nav-prev-btn`). Height `38px` (`36px` in inspector footer), `#ffffff` fill, `1px solid #d5dde9` / `#cbd5e1` border, `#0f172a` text, hovering to `#f8fafc` with `#94a3b8` border.
- **Hero CTA (`hero-cta`):** Translucent ghost pill over stadium photography. Min-height `46px`, padding `0 22px`, `999px` radius, `1px solid rgba(255,255,255,0.74)`, subtle white veil hover (`rgba(255,255,255,0.14)`).

### Chips & Pills
- **Status Chips (`scene-check-tag`, `checkpoint-tag`):** Compact pill indicators (`999px` radius, `2px 8px` padding, `11px–12px` bold) using paired tinted backgrounds and dark semantic inks (`info`, `safe`, `warn`, `danger`, `neutral`) to communicate evaluation state without loud solid blocks.
- **Timeline Filter Pills (`timeline-pill`):** Interactive filter chips (`999px` radius, `26px` height desktop / `44px` touch) displaying label + tabular count (`<em>`). Resting uses `#f8fafc` with `#e2e8f0` border; active flips to `#0f172a` solid with white ink; secondary review-only filters use a dashed border (`border-style: dashed`) to visually separate unassessed candidates.
- **Rail Status Badges (`rail-status`):** Tiny `9.8px` pill tags inside the scene rail distinguishing `completed` (blue tint + border) from `review` (amber tint + border).

### Cards & Inspection Panels
- **Studio Review Card (`studio-inspector-card`):** White inspection container (`#ffffff`, `1px solid #e2e8f0`, `16px` radius, `12px 14px` padding, ambient shadow). Houses a card header, numbered circular evidence steps (`17px` `#0f172a` badge inside `.studio-step-item`), amber-tinted rule-condition rows (`.studio-step-item.rule`), semantic outcome rows with `6px` status dots, collapsible raw/edition `<details>` drawers, and a neutral disclaimer footer.
- **Scene Sidebar Rail (`scene-sidebar`):** Sticky vertical index (`264px` desktop) containing filter pills and scene buttons (`12px` radius). Selected row highlights with `1.5px solid #4f7df3` and `#eef4ff` wash.
- **Rule Panel (`rule-panel`):** Full-width or embedded regulatory breakdown with header metadata, blue-tinted scope verdict band with circular SVG checkmark/dash indicator, expandable formal copy drawers, and separated unassessed-items drawer (`border-style: dashed`).

### Inputs & Upload Drop Zone
- **Upload Drop Zone (`file-picker`):** Centered dashed drop area (`min-height: 220px`, `22px` padding, `1px dashed #aab8c8`, `11px` radius) featuring a `50px × 50px` Pitch Green bordered icon box, Korean guidance copy, and an outlined green `.file-button`. Switches to a solid border with `#f7f9fd` tint and `164px`-tall dark `#071126` video preview once a file is selected.
- **Archive Search Input (`archive-search-input`):** Full-width rounded search field (`min-height: 46px`, `12px` radius, `1px solid #7e95b8`, leading icon, trailing clear pill). Focus applies `2px solid var(--blue)` with `2px` offset.

### Navigation
- **Landing Header (`site-header`):** Transparent absolute bar over the hero (`min-height: 78px`), swapping light-to-dark K League logo lockups and transitioning to a fixed blurred white bar (`rgba(255,255,255,0.96)`, `backdrop-filter: blur(10px)`) when scrolled (`data-scrolled="true"`).
- **Result Topbar (`result-topbar`):** Sticky light chrome (`min-height: 54px`, `rgba(255,255,255,0.94)`, `blur(10px)`, `1px solid #e2e8f0` bottom edge) holding brand lockup, vertical divider, view heading, status subtitle, and action buttons.

### Signature Component: Broadcast Player Stage (`scene-stage`)
- Deep navy rounded viewport (`#0b152a`, `18px` radius, `overflow: hidden`, `0 12px 30px rgba(15,23,42,0.12)`).
- Contains a `16:9` `#070e1d` video/image box (`object-fit: contain`), a `clip-sync-strip` with `4px` track and crisp dual marker dots (amber `#fbbf24` for key moment, sky `#60a5fa` for whistle audio), and a dark `playback-bar` with segmented frame-step controls (`step-group`), marker jump buttons, and speed selector pills (`active` highlights `#2563eb`).

### Named Rules

**The Zero-Inline-Style Rule.** Keep a strict 1:1 co-location between each TSX component/view file and its companion `style.css` directory. Pass dynamic state via semantic `className` toggles or `data-*` attributes and consume `:root` CSS custom properties—never write inline `style={{...}}` props inside components.

**The Candidate-vs-Verdict Visual Rule.** Always visually differentiate unassessed/review-only observations from completed rule evaluations using dashed borders, amber `--tone-warn-*` badges, and explicit disclaimer copy. Never reuse solid blue or green verdict badges for raw detection candidates.

## Do's and Don'ts

### Do:
- **Do** keep the studio on a single intentional light theme (`color-scheme: light`, `#f3f6fb` / `#f6f8fc` grounds, `#ffffff` cards) with `#0b152a` confined exclusively to video playback stages, the landing hero (`#06105d`), and the footer (`#11131b`).
- **Do** co-locate every TSX component and view 1:1 with its own `style.css` and reference semantic custom properties from `apps/web/src/styles/index.css`.
- **Do** apply `font-variant-numeric: tabular-nums` to all timecodes, scene numbers, checkpoint indices, clause codes, and filter counts.
- **Do** preserve `word-break: keep-all` for Korean UI prose and reset `:lang(en)` excerpts to `word-break: normal` within a `68ch` max reading measure.
- **Do** honor `prefers-reduced-motion: reduce` on all transitions, smooth scrolling, modal entrances, and loading spinners.
- **Do** expand all interactive controls to `min-height: 44px` on touch/coarse-pointer devices and mobile breakpoints (`≤ 820px` in studio, `≤ 700px` elsewhere).
- **Do** maintain WCAG AA contrast (`4.5:1` minimum for normal text), especially keeping disabled states crisp (`#64748b` on `#e2e8f0` at `opacity: 1`).

### Don't:
- **Don't** add automatic dark-mode inversion (`prefers-color-scheme: dark` overrides) that shifts analytical reading cards or regulatory clauses off the calibrated light studio ground.
- **Don't** write inline `style={{...}}` attributes in TSX components or scatter global utility classes outside co-located `style.css` files.
- **Don't** bleed dark player colors (`#0b152a`, `#071126`) into inspector cards, rule panels, or sidebars.
- **Don't** reuse completed-evaluation blue (`#1d4ed8` / `#eff6ff`) or foul danger red (`#be123c` / `#fff1f2`) badges for raw motion candidates, unverified detections, or review-only observations.
- **Don't** use Pitch Green (`#1d7a42`) for general navigation or rule actions; keep it dedicated to video upload intake and progress.
- **Don't** invent manual setup controls, confidence gauges, or verdict-locking banners that violate zero-config boundary honesty.
- **Don't** use Signal Crimson (`#e64957`) for body text or dense UI labels; reserve it for decorative rules, hero display emphasis, and brand marks.

# YGGDRASIL — DESIGN SYSTEM (`design-system.md`)
# OBSIDIAN & ALCHEMY

**Status:** Milestone M0 Baseline Design Specification  
**Aesthetic North Star:** An ancient celestial observatory, a private archive, an alchemical manuscript, and a precision modern command centre.  
**Core Tenets:** Mysterious, quiet, authoritative, tactile, legible, and practical. Zero emojis. Zero neon glow. Zero SaaS clichés. Zero external runtime assets.

---

## 1. Visual Philosophy & Source-of-Truth Notes

1. **Audit of `design.md`:** Inspection of the local workspace and remote repository confirmed no pre-existing `design.md` file was present at M0 initialization. All visual mandates from Part 7, Part 8, and Part 9 of the Yggdrasil Master Directive are codified here as the canonical design source of truth.
2. **Atmosphere over Decoration:** Yggdrasil should feel like opening a private obsidian folio inlaid with aged brass astrolabe hairlines—never a gamified RPG menu, never a glassmorphic Dribbble mockup, and never a loud corporate dashboard.
3. **Strict Restraint Rules:**
   - **No emojis** anywhere in UI copy, navigation, badges, notifications, empty states, or achievements.
   - **No gratuitous icons:** Every icon must aid recognition or signify an action (`1.5px` crisp geometric stroke via locally bundled `lucide-react` primitives).
   - **Selective gold:** Antique gold highlights focal hierarchy, active state indicators, key chart series, and thin ceremonial rules—never large flooded gold backgrounds that fatigue the eye.

---

## 2. Typography Exploration & Final Selection

Per Directive Part 7.2, three distinct typographic systems (all 100% SIL Open Font License 1.1 and locally bundleable as `.woff2` files in `assets/fonts/`) were evaluated across all five functional roles:
1. Editorial display serif
2. Modern readable sans-serif
3. Quotation typography
4. Numerical & tabular telemetry
5. UI micro-labels & instrument metadata

### Direction A: *"Imperial Inscription"* — Explored & Rejected
- **Pairing:** `Cinzel` (Display) + `Inter` (UI Sans) + `EB Garamond Italic` (Quotations) + `JetBrains Mono` (Numbers)
- **Critique:**
  - `Cinzel` renders exclusively in Roman monumental capitals (lacking true lowercase ascenders/descenders). Across multi-word academic subject titles, DSA problem headings, and `360px` Android screens, all-caps headings impair rapid word-shape scanning and push the aesthetic dangerously close to fantasy-game menus (explicitly prohibited by Part 6.6 and Part 7.4).
  - `Inter`, while technically sound, carries unmistakable generic productivity-SaaS familiarity.

### Direction B: *"Monastic Folio"* — Explored & Runner-Up
- **Pairing:** `EB Garamond` (Display & Quotations) + `DM Sans` (UI Sans) + `DM Mono` (Numbers)
- **Critique:**
  - `EB Garamond` is proportioned for long-form 16th-century book prose (`11pt–14pt` on paper). Scaled to `28px–42px` display titles on dark OLED/Retina surfaces, its low-contrast text cut feels softer and heavier than engraved astronomical plates.
  - `DM Sans` features rounded, friendly geometric terminals that soften the interface's austerity, diminishing the feeling of an authoritative precision instrument.

### Direction C: *"Celestial Observatory"* — SELECTED
- **Pairing:**
  1. **Editorial Display Serif:** **`Cormorant Garamond`** (`500 Medium`, `600 SemiBold`)
  2. **Modern Readable UI Sans-Serif:** **`Plus Jakarta Sans`** (`400 Regular`, `500 Medium`, `600 SemiBold`)
  3. **Quotation Typography:** **`Cormorant Garamond Italic`** (`400 Regular Italic`, `500 Medium Italic`)
  4. **Numerical & Tabular Typography:** **`JetBrains Mono`** (`400 Regular`, `500 Medium`)
  5. **UI Micro-Labels & Metadata:** **`Plus Jakarta Sans`** (`600 SemiBold`, uppercase, `+0.10em` tracking) & **`JetBrains Mono`** (`11px` for fingerprints, Big-O complexity, pace, and timestamps)
- **Selection Rationale:**
  - `Cormorant Garamond` was drawn specifically for display optical sizes: razor-sharp serif terminals, high stroke contrast, and tall mixed-case ascenders recall 17th-century copperplate star charts (*Harmonia Macrocosmica*) while staying effortlessly readable on mobile and desktop.
  - Reusing `Cormorant Garamond Italic` for philosophical epigraphs provides authentic chancery italic grace without loading a fourth font family, keeping Android WebView startup fast and memory-lean.
  - `Plus Jakarta Sans` offers crisp, open apertures and subtle architectural geometry—distinctly more refined than `Inter` and sharper than `DM Sans` at `13px–15px` dark-mode body sizes.
  - `JetBrains Mono` (`tabular-nums lining-nums`) guarantees vertical decimal and colon alignment across workout sets (`82.5 kg`), running paces (`04:48 /km`), Big-O notations (`O(V + E)`), and SHA-256 pairing fingerprints.
- **M1 Visual Verification Step:** During M1 foundation setup, a live comparative typography specimen harness will be rendered across `360px`, `390px`, and `1440px` viewports to fine-tune optical tracking and dark-mode font-smoothing (`-webkit-font-smoothing: antialiased`).

### Type Scale & Optical Rules

| Token | Font Family | Weight | Desktop Size / Line | Mobile Size / Line | Tracking | Usage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `--text-hero` | `Cormorant Garamond` | 500 | `40px / 1.12` | `30px / 1.15` | `-0.02em` | Command Centre greeting, major milestone headers |
| `--text-h1` | `Cormorant Garamond` | 600 | `30px / 1.18` | `24px / 1.20` | `-0.015em` | Module page titles (`text-wrap: balance`) |
| `--text-h2` | `Cormorant Garamond` | 600 | `22px / 1.25` | `20px / 1.25` | `-0.01em` | Section headers, card group titles |
| `--text-h3` | `Plus Jakarta Sans` | 600 | `16px / 1.35` | `15px / 1.35` | `-0.005em` | Card titles, subject & problem titles |
| `--text-quote` | `Cormorant Garamond` | 400 Italic | `20px / 1.55` | `18px / 1.55` | `+0.005em` | Philosophical quotations & epigraphs |
| `--text-body` | `Plus Jakarta Sans` | 400 | `14.5px / 1.60` | `14.5px / 1.58` | `0em` | Primary notes, descriptions, form inputs (`16px` input floor on Android if needed to prevent zoom) |
| `--text-ui` | `Plus Jakarta Sans` | 500 | `13.5px / 1.40` | `13.5px / 1.40` | `+0.005em` | Buttons, navigation items, filter pills, table cells |
| `--text-label` | `Plus Jakarta Sans` | 600 | `11px / 1.30` | `11px / 1.30` | `+0.10em` | Uppercase engraved field labels & section indices |
| `--text-metric-lg` | `JetBrains Mono` | 500 | `28px / 1.15` | `24px / 1.15` | `-0.02em` | Primary KPI counters, pace, XP, weight PBs (`tabular-nums`) |
| `--text-mono` | `JetBrains Mono` | 400 | `12.5px / 1.45` | `12px / 1.45` | `0em` | Timestamps, course codes, complexity, sync fingerprints |

---

## 3. Colour System — Obsidian, Brass & Warm Ivory

Defined in perceptual **OKLCH** with exact sRGB **Hex** fallbacks. Pure `#000000` paired with pure `#FFFFFF` causes uncomfortable halation (astigmatism blur); Yggdrasil uses deep mineral obsidian (`#08080A`–`#1A1A20`) paired with restrained warm ivory (`#EDE7DB`).

### 3.1 Surface Elevation Hierarchy (Luminance Depth, Not Heavy Drop Shadows)

| Token | Hex | OKLCH | Role |
| :--- | :--- | :--- | :--- |
| `--surface-void` | `#08080A` | `oklch(13.2% 0.004 285)` | Outer window canvas, atmospheric backdrop base |
| `--surface-obsidian` | `#0D0D10` | `oklch(15.8% 0.005 285)` | Primary workspace background, desktop sidebar |
| `--surface-graphite` | `#131317` | `oklch(18.9% 0.006 285)` | Standard cards, table containers, list panels |
| `--surface-charcoal` | `#1A1A20` | `oklch(22.1% 0.008 285)` | Modals, mobile bottom sheets, form fields, raised controls |
| `--surface-ash` | `#222229` | `oklch(25.6% 0.009 285)` | Hover row highlight, active segmented control background |

### 3.2 Alchemical Gold & Bronze Accents

| Token | Hex | OKLCH | Contrast vs `#0D0D10` | Role |
| :--- | :--- | :--- | :--- | :--- |
| `--gold-champagne` | `#DFC496` | `oklch(82.5% 0.068 82)` | `11.4 : 1` (AAA) | Specular text highlights, keyboard focus ring, primary PB numerals |
| `--gold-antique` | `#B89558` | `oklch(68.2% 0.088 78)` | `6.9 : 1` (AA+) | Primary action fill/accent, active nav marker, primary chart line |
| `--gold-muted` | `#8E7243` | `oklch(55.4% 0.074 77)` | `4.2 : 1` (Large/UI) | Secondary chart series, ornamental astrolabe rules, progress fill |
| `--bronze-dark` | `#59462A` | `oklch(39.8% 0.054 75)` | Decorative / Border | Subtle metallic card borders, inactive timeline tracks |

*(Note: Primary filled buttons use `--gold-antique` `#B89558` or `--gold-champagne` `#DFC496` background with deep obsidian ink `#0D0D10` text, yielding `6.9:1` to `11.4:1` contrast!)*

### 3.3 Manuscript Ink Hierarchy

| Token | Hex | OKLCH | Contrast vs `#0D0D10` | Role |
| :--- | :--- | :--- | :--- | :--- |
| `--ink-ivory` | `#EDE7DB` | `oklch(92.6% 0.016 84)` | `15.6 : 1` (AAA) | Primary headings and body copy |
| `--ink-parchment` | `#B3ABA0` | `oklch(74.2% 0.014 82)` | `8.6 : 1` (AAA) | Secondary copy, subtitles, inactive navigation |
| `--ink-pewter` | `#7E7870` | `oklch(57.2% 0.012 80)` | `4.6 : 1` (AA) | Metadata, timestamps, input placeholders |
| `--ink-disabled` | `#4D4944` | `oklch(40.1% 0.009 80)` | Disabled state only | Explicitly disabled controls |

### 3.4 Mineral Semantic States (Harmonized, Non-Neon)

| State | Fill / Border Token | Text / Icon Token | Usage |
| :--- | :--- | :--- | :--- |
| **Verdigris (Verified / Complete / Independent Solve)** | `rgba(110, 152, 135, 0.14)` / `#3D5C51` | `#8FB8A7` (`8.1:1` contrast) | Completed tasks, independently solved DSA problems, verified backups, paired mTLS active |
| **Alchemical Amber (Revision / Assisted / Conflict)** | `rgba(200, 141, 72, 0.14)` / `#6B4A23` | `#DFA868` (`8.4:1` contrast) | Solved with assistance, needs revision, upcoming <48h deadline, unresolved sync conflict |
| **Mineral Cinnabar (Overdue / Revoked / Error)** | `rgba(184, 90, 82, 0.15)` / `#6E322E` | `#E3928B` (`7.2:1` contrast) | Overdue deadlines, validation errors, destructive Hold-to-Confirm actions, revoked devices |

### 3.5 Alpha Borders & Hairline Dividers
- `--border-hairline`: `rgba(237, 231, 219, 0.07)` (`1px solid`)
- `--border-elevated`: `rgba(237, 231, 219, 0.12)` (`1px solid`)
- `--border-alchemical`: `rgba(184, 149, 88, 0.24)` (`1px solid` for focused/featured surfaces)

---

## 4. Background Artwork & Atmospheric Layering

### 4.1 Local Asset Bundle
- **Desktop Widescreen (16:9):** `assets/backgrounds/obsidian-celestial-desktop.png`
- **Android Portrait (9:16):** `assets/backgrounds/obsidian-celestial-mobile.png`

### 4.2 Selective Placement & Legibility Rules
- **Where used:** Selectively applied behind the **Command Centre** hero header, the **Growth** observatory view, and the **Device Pairing** ceremonial screen—never tiled blindly behind dense data tables or long forms where pure `--surface-obsidian` maximizes reading comfort.
- **Legibility Vignette Overlay:** Whenever rendered, the background artwork sits beneath a calibrated radial/linear obsidian scrim:
  ```css
  background-image:
    radial-gradient(circle at 50% 35%, rgba(13, 13, 16, 0.58) 0%, rgba(8, 8, 10, 0.94) 78%),
    linear-gradient(180deg, rgba(8, 8, 10, 0.35) 0%, #0D0D10 100%);
  ```
  guaranteeing primary text maintains `>= 12:1` contrast across every pixel.

---

## 5. Philosophical Quotations System

Original, unattributed reflections exploring **ambition, discipline, failure, time, growth, knowledge, becoming, mastery, and persistence**—written with mythological and philosophical gravity, never cliché hustle-culture slogans, and never falsely attributed to historical authors.

### 5.1 Tone Benchmark & Sample Original Lines
- *"Icarus laughed as he fell, for he knew to fall means to once have soared."* *(Directive Reference)*
- *"Stone does not yield to the violence of a single blow, only to the patience of the chisel that returns at dawn."*
- *"An empty ledger is neither failure nor virtue; it is merely unshaped iron waiting for the furnace."*
- *"Mastery keeps no witnesses; what is forged in quiet hours announces itself only when tested by weight."*
- *"Time takes everything that is merely wished for, and compounds everything that is deliberately practised."*
- *"To map an unknown sky, one must first record every night the stars refused to appear."*
- *"Failure recorded honestly becomes an instrument; failure hidden becomes a cage."*

### 5.2 Placement & User Control
- **Permitted surfaces:** Command Centre daily epigraph (1 deterministic quotation per calendar day), selected empty states (e.g., fresh database before first entry), Growth level transitions, and milestone unlocks.
- **Prohibited surfaces:** Never inside validation errors, dense forms, sync conflict modals, or backup/restore warnings.
- **User Toggle:** `Settings -> General -> Philosophical Quotations` (`Enabled` by default; switching to `Disabled` cleanly collapses all quotation blocks across the entire application immediately).

---

## 6. Component Architecture & Spatial Rhythm

- **Spacing Grid:** Base `4px` unit (`4, 8, 12, 16, 20, 24, 32, 40, 48, 64px`).
- **Corner Radii (Architectural & Consistent — Not Bubbly):**
  - `--radius-xs`: `3px` (tags, status badges, inline keyboard hints)
  - `--radius-sm`: `6px` (buttons, inputs, segmented controls)
  - `--radius-md`: `10px` (standard cards, panels, tables)
  - `--radius-lg`: `14px` (modals, Android bottom sheets)
- **Buttons:**
  - **Primary (`Alchemical Gold`):** `#B89558` fill (`#DFC496` hover), `#0D0D10` medium-semibold label, `1px` subtle top inner highlight `rgba(255, 245, 224, 0.22)`.
  - **Secondary (`Graphite Brass`):** `#1A1A20` fill, `1px solid rgba(184, 149, 88, 0.28)`, `#EDE7DB` label.
  - **Ghost:** Transparent fill, `#B3ABA0` -> `#EDE7DB` hover.
  - **Destructive (`Hold-to-Confirm`):** For irreversible or high-impact operations (Revoke Device, Restore Database Over Current Data, Delete Semester), pressing and holding fills a `1.2s` mineral-cinnabar progress sweep across the button (with keyboard `Enter` hold or explicit confirmation fallback for accessibility).
- **Charts (`Recharts` Obsidian Theme):**
  - Transparent SVG canvas, hairline dashed horizontal gridlines (`rgba(237, 231, 219, 0.06)`), `JetBrains Mono` `11px` axis ticks (`#7E7870`), `1.75px` crisp antique-gold stroke (`#B89558`) with restrained subtle vertical area fade (`rgba(184, 149, 88, 0.14)` -> `0`), custom dark charcoal tooltip (`#1A1A20` with `1px` brass border).
  - **Empty Chart Integrity:** When fewer than the minimum meaningful data points exist, render an honest architectural empty state (`"No completed runs recorded in this range"`) rather than plotting fabricated zero baselines or demo curves.

---

## 7. Responsive Ergonomics — Desktop vs. Android

Desktop and Android use dedicated structural shells sharing the same domain services and component primitives:

### 7.1 Desktop Shell (MacBook Air M2 — `>= 1024px`)
- **Dedicated Left Sidebar (`248px` fixed, collapsible to `68px` rail):** Houses Yggdrasil wordmark, quick command search (`Cmd+K`), the 7 primary destinations + Settings, and a live compact Local Sync status pill at the bottom.
- **Multi-Column Workspace:** `max-width: 1440px` centered workspace with asymmetrical editorial grids (e.g., `7fr / 5fr` on Command Centre; master-detail split panes on Academics and Placement/DSA).
- **Keyboard-First Interactions:** `Cmd+K` expandable search/quick-action palette, `N` quick create (when outside inputs), arrow-key list navigation, explicit `:focus-visible` `1.5px` `--gold-champagne` outline with `2px` offset.

### 7.2 Android Shell (`< 768px`, tested from `360px` upward)
- **Zero Squeezed Sidebars:** Desktop sidebar never renders on mobile.
- **Restrained Bottom Navigation Bar (`56px` + `env(safe-area-inset-bottom)`):**
  - 5 primary thumb-reach destinations (**Centre**, **Tasks**, **Study** [Academics & DSA switcher], **Fitness** [Gym & Run], **More** [Growth, Analytics, Sync & Settings]).
  - Minimum `48×48px` touch targets (Fitts's Law), thumb-reachable primary Floating/Bottom Action trigger, bottom-sheet drawers (`max-height: 90dvh`) for data entry so one-handed reach stays effortless.
- **Zero Horizontal Overflow:** Tables transform cleanly into structured stacked telemetry cards below `768px` so horizontal scrolling is never forced on `360px` viewports.

---

## 8. Motion, Scrolling & Accessibility

- **Timing & Easing:** Fast, physical, interruptible transitions:
  - Micro-interactions (press squash `scale(0.985)`, icon crossfade, pulse-to-confirm): `140ms cubic-bezier(0.2, 0, 0, 1)`.
  - Layout expansions, origin-aware menus, bottom-sheet entrances: `240ms cubic-bezier(0.22, 1, 0.36, 1)`.
  - Command Centre scroll-linked parallax on background orbital geometry: subtle `0.12x` vertical transform via `requestAnimationFrame` / CSS scroll-driven transforms (GPU-composited `transform` and `opacity` only—never animating `top`, `height`, or `box-shadow`).
- **Doherty Threshold (`< 100ms` local feedback):** Because SQLite is local, writes complete in single-digit milliseconds; skeleton handoffs appear only if an expensive query or backup encryption exceeds `120ms` (preventing sub-frame loading flashes).
- **Reduced Motion Compliance:**
  ```css
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
  ```
  All parallax, magnetic button offsets, and scale transforms disable automatically when OS reduced-motion is active (or overridden in `Settings -> General`).

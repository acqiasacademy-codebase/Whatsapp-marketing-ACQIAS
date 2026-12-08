# Broadcast Desk design system (v2 — soft cards)

## Foundations

The interface is built with an app-owned stylesheet (`src/app/globals.css`) and native React primitives under `src/components/ui`. It does not require Tailwind, a generated component library or a CSS-in-JS runtime. Type is set in Geist (`geist` package, loaded through `next/font` with no network request at runtime).

### Color tokens

| Token | Value | Use |
| --- | --- | --- |
| `--bd-canvas` | `#f3f3f5` | App background |
| `--bd-surface` | `#ffffff` | Cards, sidebar, dialogs |
| `--bd-surface-muted` | `#f6f6f8` | Inputs, nested tiles, table headers |
| `--bd-text` / `--bd-text-soft` / `--bd-muted` | `#15151a` / `#46464f` / `#7a7a86` | Text hierarchy |
| `--bd-ink` | `#17171b` | Primary buttons, active tabs, outbound chat bubbles, toasts |
| `--bd-accent` | `#3f9a73` | Soft green highlight (WhatsApp-adjacent, deliberately muted): chart emphasis, stat icons, bullets, unread badges |
| `--bd-mint` | `#d4eadd` | Login showcase panel, avatars |
| `--bd-blue` / `--bd-blue-soft` | `#2f55d4` / `#eaf0ff` | Current navigation, selected rows, links |
| `--bd-success`, `--bd-warning`, `--bd-danger` | green, amber, red (each with a `-soft` tint) | Status chips and notices |

Broadcast Desk is light-only and ignores `prefers-color-scheme`.

### Shape, depth and pattern

Cards use 22px radii, controls 13px, tiles 14–18px, tabs and chips are fully pill-shaped. Surfaces are separated by 1px hairline borders only; the interface uses no drop shadows. Hatched fills (`--bd-hatch`, `--bd-hatch-grey`) mark empty chart tracks, progress tracks and empty-state icons.

### Components

- **Page frame**: floating rounded sidebar (workspace card, grouped navigation, settings promo, user row), breadcrumb top bar. The sidebar and login page are fixed to the device height and compress their spacing on short screens instead of scrolling.
- **`StatCard` / `StatGrid`**: metric card with tinted icon, large value, supporting line and optional round arrow link.
- **`SegmentedTabs`**: pill tab group with dark active state and optional counts; replaces select filters for short option sets.
- **`PersonCell`**: tinted initial avatar with name and secondary line for table rows.
- **Buttons**: ink-gradient primary, white outlined secondary, ghost, danger. **Inputs**: soft grey fill that turns white with an ink focus ring.
- **Tables**: muted header band, roomy rows, tabular numerals, dot-prefixed status chips.
- **Charts** (Recharts): grey bars with one green peak and a dark tooltip on the dashboard; green and blue grouped bars on reports; a dotted semicircle gauge for delivery rate.
- **Inbox**: soft list rows with blue selection, ink outbound bubbles and white inbound bubbles.

### Content rules

- Page titles name the current task or workspace section; no decorative eyebrows.
- No status indicator, trend or number is shown unless it comes from application data. The login showcase panel describes features and shows no figures.
- Icons come from the Lucide line icon set.
- `prefers-reduced-motion` disables non-essential motion.

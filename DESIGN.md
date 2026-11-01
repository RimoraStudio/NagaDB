# NagaDB Design System

## Design read

NagaDB is a desktop-first database control plane for technical operators. Keep the existing dark, dense developer-tool language, while making each engine surface match its actual data model. **DESIGN_VARIANCE 4 · MOTION_INTENSITY 2 · VISUAL_DENSITY 8.**

## Visual direction

Use a restrained Swiss/industrial operations-console direction: clear grids, compact typography, crisp borders, and meaningful status color. Redis and other non-relational engines get native dashboards and resource pages; do not reuse SQL labels or controls just to make layouts look consistent.

## Tokens

Use the CSS custom properties in `apps/web/src/index.css`; do not introduce page-local palette values.

- Dark background `--bg: #0a0b0d`; surface layers `#101317`, `#161a20`, `#1d232b`.
- Primary accent `--accent: #3ddc84`; reserve it for focus, active states, and positive actions.
- Text and semantic colors come from `--foreground`, `--muted`, `--faint`, `--danger`, and `--warn`.
- Light theme remains supported through the same semantic tokens.

## Type and spacing

- Geist Variable for interface text; JetBrains Mono for identifiers, values, and aligned metrics.
- Use the existing compact scale: 4 / 8 / 12 / 16 / 24 / 32 px.
- Use tabular numerals for metric values. Keep secondary labels quiet but readable.
- Dense tables are desktop-first; stack metric groups and convert wide tables to horizontally scrollable or row-card layouts on narrow viewports.

## Components and interaction

- Compose existing `Card`, `Button`, `Field`, `Select`, `Badge`, `Table`, `Modal`, and skeleton primitives from `components/ui.tsx`.
- Keep one consistent border treatment; avoid gradients and decorative card stacks.
- Engine-specific database pages retain native content but share the database header/status treatment, 16px section rhythm, and a named `Connection` card. Reveal credentials on demand inside that card; avoid engine-only header actions that duplicate connection functionality.
- Every data view handles loading, empty, error/retry, and populated states.
- Destructive actions require explicit confirmation and explain whether remote data changes.
- Keep read-only Redis browsing distinct from Redis writes. Logical DB registration and removal affect NagaDB metadata only; never imply that Redis keys were created or deleted.
- Keyboard focus is visible via the existing `:focus-visible` token rule; icon-only buttons need labels.

## Engine-native page boundaries

- Server detail chooses its navigation and overview by engine.
- Database detail delegates to the engine-specific surface (SQL, MongoDB documents, Redis keyspace) instead of rendering irrelevant tabs.
- Keep adapter data fetching and engine-only controls inside engine-specific page modules. Shared shell components own navigation and layout, not database semantics.
- Do not display extensions on engines that do not support them; never infer feature support from a generic database-shaped response.

## Motion

Prefer no motion for data refresh. Use brief, token-consistent transitions only for state changes; respect `prefers-reduced-motion` already defined in `index.css`.

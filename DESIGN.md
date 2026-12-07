# Design System (`buddhi-ai`)

## Component Library
- **`angular.lk` (`@buddhilive`)**: All shared UI primitives live under `src/app/components/ui/` and follow `angular.lk` patterns (`LkButton`, `LkDropdownMenu`, `LkBreadcrumb`, `LkSidebar`, `LkSeparator`, etc.) backed by `@angular/cdk` and Tailwind CSS v4.

## Theming & Color Mode
- **`ThemeService`** (`src/app/services/theme.service.ts`): Signal-based runtime manager for color mode (`light` | `dark` | `system`), theme palette, style preset, and typography (`bodyFont` / `headingFont`).
- **Tokens**: Defined in `src/app/lib/tokens/themes.ts` and `src/styles.css`.
- **Accessibility**: Standard WCAG 2.2 AA compliance (4.5:1 text contrast, 3:1 UI contrast, keyboard operability, visible focus rings, and accessible labels on icon-only controls).

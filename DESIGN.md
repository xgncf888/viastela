# Viastela Design System (`DESIGN.md`)

Unified Cross-Platform Design Standard (`Web` · `iOS` · `Android`):
- **Frontend Stack**: **Expo SDK 58 + Expo Router + React Native / `react-native-web` + TypeScript** (`app/_layout.tsx`, `src/ui/theme.ts`).
- **Default Theme**: **Warm Paper (`暖色纸感` · `#FAF9F5`)** — unified warm-paper canvas and sidebar with pure white `#FFFFFF` cards and `#F5F4ED` secondary recessed controls.
- **Selectable Dark-Gold Theme**: **Obsidian Gold (`星途暗金` · `#121318`)** — deep obsidian canvas with `#1A1C23` cards and `#F5B942` luminous gold accents.

## 1. Unified Surface & Color Hierarchy

| Semantic Token | `Warm Paper` (Default Light) | `Obsidian Gold` (Selectable Dark-Gold) | Role |
| :--- | :--- | :--- | :--- |
| `paper` | `#FAF9F5` | `#121318` | Unified app canvas & left navigation rail |
| `card` | `#FFFFFF` | `#1A1C23` | Primary cards, ledger sheets & active segmented pill |
| `paperDeep` | `#F5F4ED` | `#22252F` | Recessed filter tracks, time badges & secondary controls |
| `stageBg` | `#F3F1EA` | `#121318` | Stage canvas surface |
| `ink` | `#141413` | `#F4F3EF` | Primary ink text |
| `muted` | `#65635D` | `#9CA3AF` | Secondary descriptions & metadata |
| `line` | `#DCDAD3` / `#E5E3DB` | `rgba(245, 185, 66, 0.22)` | Hairline structural borders |
| `accent` | `#D97757` (Terracotta) | `#F5B942` (Obsidian Gold) | Primary interactive highlight & active rail bar |
| `fill` | `#F5F4ED` | `#22252F` | Recessed fills (same value as paperDeep in light mode) |
| `danger` / `dangerFill` | `#B53333` | `#F87171` | Destructive actions and errors only (delete account, discard on sign-out, save failed) |
| `dangerSoft` | `#F8EEEB` | (keep current value in theme.ts) | Soft background for destructive or error states |

## 2. Shell & Component Craftsmanship

1. **Unified Canvas & Sidebar**: The sidebar rail shares the `#FAF9F5` (`#121318` in dark mode) background (`color.paper`) with a `1px` border divider, elevating the active item with a `2.5px` accent indicator bar and subtle card surface.
2. **Tactile Segmented Filter Track**: Filter bars use a recessed `#F5F4ED` container (`<ChipGroup segmented>`) with an elevated `#FFFFFF` active pill (`<Chip segmented>`) and tactile press feedback.
3. **Tabular Numerals & Single-Line Timestamps**: All figures, durations, and dates enforce `tabular-nums lining-nums` and single-line badges.

## 3. Color usage rules

1. **One solid accent per screen.** At most one solid `accent`-filled button or element per screen, used for the main action. Everything else uses secondary or ghost. Today's first screen: the only solid accent is 「记录」.
2. **Destructive actions are never solid accent.** They use ghost or secondary plus `tone="danger"` (`#B53333`). A confirmation dialog's safe option (such as 「先不退出」 or 「取消」) is secondary and gets default focus.
3. **No hex values outside `src/ui/theme.ts`.** Pages and features only use theme tokens and shared `src/ui` components (lint enforces this).
4. **Dialogs**: render at the root, no fade, opaque `surface` card, and toasts queue while a dialog is open. Esc or a mask click always means the safe option.

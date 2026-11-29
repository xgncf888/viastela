# Agent rules

This is Yifeng's personal life-management app (`星途`). The product display name lives only in `src/config/brand.ts`. These rules apply to every coding agent.

## Stack & Web Foundation

- One Expo / React Native + TypeScript codebase (`Expo SDK 58`, `Expo Router`, `react-native-web`) + Supabase targeting Web, Android, and iOS.
- Web uses the official Expo Web pipeline (`expo start --web` and `expo export --platform web`). Never add a custom bundler (`vite`) or hand-written `react-native` DOM compatibility shims.

## Ownership

| Path | Owner | Responsibility |
| --- | --- | --- |
| `app/` | shell | Expo Router entry screens |
| `src/features/*` | feature | Domain screens (`today`, `trend`, `me`, `record`, `auth`, `weight`, `shell`) |
| `src/core/` | core | Pure TypeScript domain logic & unit tests (no React, React Native, Expo, or Supabase) |
| `src/data/` | data | Supabase calls & client storage |
| `src/ui/` | ui | Shared React Native UI components & theme tokens (`theme.ts`) |
| `src/config/`, `scripts/` | platform | Brand config, PWA stamping, and CI checks |

## Git & Delivery Boundaries

- One focused change per PR; never push directly to `main`, and never merge without explicit approval from Yifeng.
- Changes touching login, account deletion, session handling, or database migrations require prior approval and their own dedicated PR.
- Never commit secrets or run migrations against the hosted Supabase database.
- Never skip tests or weaken assertions to make CI green.
- Stop and ask before making directional trade-offs or adding features.

## Product Invariants

- `src/core` is pure TypeScript. No React, React Native, Expo, or Supabase.
- `src/data` is the only place that calls Supabase.
- Screens and feature UI take colors and sizes from `src/ui/theme.ts`. Do not write raw colors or sizes there.
- The capitalized display name lives only in `src/config/brand.ts` (enforced by `npm run check:brand`).
- Record ids are client UUIDs. Retries reuse the same id.
- `local_day` is frozen at write time. Do not recompute history when the day-switch or timezone changes.
- Runtime stores must never pre-populate demo or mock seed records.
- Do not edit a migration that has already been applied.
- UI copy is Chinese.

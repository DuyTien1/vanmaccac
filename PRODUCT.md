# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primarily used by the owner, their friends, and a small group of regular readers of Chinese-to-Vietnamese xianxia web novels; it does not yet have a large public user base. Secondary operational roles exist for trusted admin, translator, and editor accounts managed via RBAC.

## Product Purpose

**Vân Mặc Các** is a Vietnamese reading, AI-translation, and editorial studio web app for xianxia novels. It keeps the entire lifecycle—shelving and reading books, pulling raw chapters, batch-translating with multiple AI providers, auditing leftover Hanzi, managing terminology glossaries, syncing with Supabase/PostgreSQL, and managing admin access—fast, smooth, and reliable in one place.

## Positioning

A unified personal/small-group library and translation workbench that pairs a minimalist xianxia reading room with multi-provider AI key rotation (Gemini, XingchiAPI, Index-Translate, free OpenAI-compatible pools), leftover Hanzi auditing, consistent glossary enforcement, incremental Cloud delta sync, and offline-capable PWA reading.

## Operating Context

- Used on both desktop and mobile browsers (with installable PWA and offline reading support).
- Core workflows across views: **Tàng Kinh Các** (`library` — tiered bookshelf gallery), **Đọc Truyện** (`reader` — chapter selection and reading), **Thống Kê & Quản Lý** (`stats` — overview dashboard, Cloud/backup/raw system management, and owner-only Admin account management), **Dịch Hàng Loạt** (`batch`), **Rà Soát Hán Tự** (`auditor`), **Từ Điển Thuật Ngữ** (`glossary`), and **Cấu Hình AI** (`settings` — AI providers, keys, model testing, and cooldown stats).
- Guest readers can browse the library, read novels, and view stats/overview without logging in, while editing, translation, AI config, and admin management are gated by session permissions.

## Capabilities and Constraints

- **Preserve every element and feature:** Do not remove, hide, or cut any existing parts or functionality.
- **Preserve layout structure:** Visual design may be refined, but established layouts and workflows must remain unchanged.
- **Performance & reliability:** Every flow must run smoothly, stably, and professionally (delta sync rather than blind overwrites, lazy loading, Tier-1 metadata library shelves, non-destructive edits).
- **Language:** Vietnamese UI and novel reading copy; Chinese source text handled cleanly in translation and Hanzi auditing workflows.
- **Platform details:** Web app (React 19 + Vite + Express/Vercel API + Supabase/PostgreSQL) with installable PWA support.
- **Security:** API keys stored encrypted server-side in the Database Key Vault (zero plaintext exposure) with explicit localStorage caching only when requested.

## Brand Commitments

- **Name:** Vân Mặc Các (Tiên Hiệp Văn Khố).
- **Binding visual constraint (from user):** Minimalist library aesthetic blended with a **xianxia (fantasy)** style carrying a **somewhat dark, somber tone**.
- **Scope constraint:** Existing layout structure stays intact; future visual updates refine surface, tone, typography, and finish without cutting features or shifting layouts.

## Evidence on Hand

- Production React/TypeScript codebase under `src/` and serverless/Express API under `api/` and `server.ts`.
- Real brand & PWA icon assets in `public/` (`favicon.svg`, `favicon.ico`, `apple-touch-icon.png`, `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`).
- Static zero-runtime Iconsax SVG icon library in `src/components/IconsaxIcon.tsx`.
- Live novel, chapter, glossary, and progress records sourced from Supabase/PostgreSQL and local browser storage. Do not fabricate user counts, reviews, testimonials, or benchmarks.

## Product Principles

1. **Nothing removed:** Every existing tool, section, and control remains available.
2. **Layout stability:** Refine visual polish inside the established layouts rather than restructuring pages unasked.
3. **Smooth & dependable:** Prioritize fast loading, stable state sync, and clear error feedback over decorative bloat.
4. **Minimalist somber xianxia library:** Keep interfaces quiet, restrained, and atmospheric without clutter or noisy chrome.

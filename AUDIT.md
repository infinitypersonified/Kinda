# Kinda product audit and implementation record

Date: 2026-12-02

## Baseline findings

- Kinda is a Vite/React client backed by Supabase Edge Functions, Postgres/RLS, Realtime, push notifications, calendar integrations, and Telegram integration.
- The active client still has a large `src/App.jsx` monolith. The safest first step was to add social boundaries around the new Friends and Inbox surfaces without moving unrelated legacy flows.
- Existing task, recurring-task, timer, circle, circle-chat, activity, streak, badge, challenge, notification, calendar, and Telegram workflows were preserved.
- The previous nested duplicate project was a separate copy with its own source, build output, dependencies, and package files. It was removed only after confirming the root project was the active application.
- `old-data.sql` and `old-data-copy.sql` contained user records and password hashes. They were removed from the working tree. Existing Git history still needs separate history remediation if those files were ever pushed.

## Implemented

- Friends Hub with friend search, requests, meaningful activity, quick actions, and responsive states.
- Direct-message foundation with canonical one-to-one conversations, participant-only access, message history, reactions, read markers, editing/deletion endpoints, push notification delivery, and an Inbox UI.
- Friendship-streak and shared-goal schema with foreign keys, indexes, RLS read policies, duplicate check-in protection, accepted-friend checks, and API transitions.
- Friends Hub controls for streak invitations, acceptance, check-ins, pausing, shared-goal creation, and contributions.
- Backend encouragement endpoint and milestone-ready schema.
- Social contract verification script: `npm run test:social-contracts`.
- Production build, TypeScript checks, Supabase function checks, and editor diagnostics pass.

## Architecture direction

The next safe modularization boundary is `src/features/social/`: move the Inbox, Friends Hub, and shared-growth view there first, then extract messaging hooks and API clients. Avoid a wholesale `App.jsx` rewrite while existing users and local state flows depend on it.

Social state transitions should remain server-authoritative. The frontend may optimistically render loading and success states, but friendship membership, message authorization, streak membership, check-in uniqueness, and goal membership must continue to be enforced by the Edge Function and database policies.

## Remaining production-hardening work

1. Add Realtime subscriptions and typing indicators to direct messages; the current Inbox uses reliable request/refresh flows but does not yet render live typing state.
2. Add explicit notification-preference storage and controls for message, streak, encouragement, and activity categories.
3. Add the dedicated friendship profile, streak detail, shared-goal detail, and milestone timeline screens; the current Friends Hub is the first integrated surface.
4. Make shared-goal contribution updates transactional through a database function to eliminate lost updates during simultaneous contributions.
5. Add server-side milestone generation/idempotency and a background job for streak milestones.
6. Add authenticated integration tests against a disposable Supabase project, including cross-user RLS denial tests and timezone-boundary cases.
7. If sensitive SQL dumps were pushed previously, use an approved history-removal process and rotate any exposed credentials. Do not rewrite shared history implicitly.

## Risks

- The client bundle remains larger than ideal because the existing application is still monolithic; modularization should be incremental and regression-tested.
- Streak day boundaries are stored with the caller's declared timezone. A later scheduled reconciliation job should validate timezone changes and calculate milestone counts centrally.
- Existing migration files and user changes were preserved; migrations must be applied in order in a staging Supabase project before production.

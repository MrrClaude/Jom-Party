# MovieTogether: rules for the AI agent

MovieTogether is a web app where friends watch a video in sync. Real people will use it, so build for production.
The full requirements are in `docs/PROJECT_SPEC.md`. Read it before planning any phase. If code and spec disagree, ask me.

## Stack (do not change without asking)
- `frontend/`: React, Vite, Tailwind CSS, React Router, Laravel Echo with pusher-js
- `backend/`: Laravel 13 (PHP 8.3+), Sanctum cookie authentication, Laravel Reverb
- MySQL 8, Redis (cache, queue, sessions)
- Tests: Pest (backend), Vitest (frontend), Playwright (end to end)
- Use current stable versions and commit the lock files. Check official docs before using an API you are not sure about.

## How to work
- Plan first. Show the plan and wait for my approval before writing code.
- Build only the current phase. Do not start the next one.
- Small commits with clear messages. Never run `git push`.
- A phase is done only when tests, lint and build pass and you have checked the pages in the browser at 375px and 1440px.
- Never say something works unless you ran it. Report what you did not test.
- Do not delete or weaken a test to make it pass.
- Explain new concepts to me in simple English.

## Code rules
- The server decides everything about permissions and playback state. Never trust the frontend.
- Validate all input with Form Requests. Authorize with Policies.
- Database changes only through migrations.
- Thin controllers. Business logic goes in services.
- Every screen has loading, empty and error states.
- No fake data or placeholder buttons left after the phase that replaces them.

## Security
- Never commit secrets or `.env`. Keep `.env.example` up to date.
- No auth tokens in localStorage.
- Render user text as plain text. No `dangerouslySetInnerHTML`.
- Rate limit login, registration, room joining, playback commands and chat.
- Ask before installing a package, running a destructive command or changing production.

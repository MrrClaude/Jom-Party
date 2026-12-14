# MovieTogether: Antigravity prompts

## Setup
1. Make an empty folder `movietogether` and run `git init` inside it.
2. Put `AGENTS.md` in that folder. Put `PROJECT_SPEC.md` and this file in `movietogether/docs/`.
3. Open the folder in Antigravity IDE and choose Planning mode (or start the message with `/plan`).
4. Use a new conversation for each phase. Read each plan before you approve it.

## Phase 0: Setup
```
Read AGENTS.md and docs/PROJECT_SPEC.md completely.
First, tell me any contradictions, risks or missing decisions. Do not code yet.
Then plan Phase 0 only:
- check my installed PHP, Composer, Node, MySQL and Redis versions and tell me what is missing
- create frontend/ and backend/ with the stack in AGENTS.md
- set up lint, formatting, tests, .env.example, CI and a README with run commands
Done when both apps start locally and one sample test passes in each.
```

## Phase 1: Frontend with sample data
```
Plan and build Phase 1 only: every page in section 4 of the spec, using sample data.
Create design tokens and reusable components first, then the pages.
Keep sample data in one folder so it is easy to remove later.
Include loading, empty and error states, and form validation.
No backend work.
Done when build and tests pass and you show screenshots of each page at 375px and 1440px.
```

## Phase 2: Accounts and database
```
Plan and build Phase 2 only: all migrations and models from section 5, Sanctum cookie
authentication with email verification and password reset, profile, avatar and
account deletion. Connect the frontend and remove the sample data for these pages.
Write Pest tests for success, validation failure, unauthorized access and rate limits.
Use a local mail catcher or the log driver for email.
```

## Phase 3: Rooms
```
Plan and build Phase 3 only: create, join by code and invite link, recent rooms, leave,
lock, close, kick, ban, host transfer, with Policies.
Write tests proving a non-member and a member cannot do host actions.
```

## Phase 4: Synchronization (most important)
```
Plan Phase 4 only, following section 6 of the spec exactly. Before coding, explain to me
in simple English with a timeline example: server anchor, clock offset, version number
and drift correction.
Then build it for direct MP4/WebM with the player adapter interface and Reverb.
Put the position and drift math in pure functions with unit tests.
Include the 10 minute host takeover and the server-side removal of kicked users.
Write a Playwright test with two users that checks play, pause, seek, late join and
reconnect, and prints the measured drift.
```

## Phase 5: Chat and social
```
Plan and build Phase 5 only: live chat with history, delete message, emoji reactions,
participant list, join and leave notices, report abuse, watch history and favorites.
Test that script and HTML in a message is shown as plain text.
```

## Phase 6: YouTube, Vimeo and HLS
```
Plan and build Phase 6 only: add YouTube, Vimeo and HLS adapters following section 7.
Read the current official docs for each player and the YouTube developer policies first.
Do not change the sync hook for one provider; change the adapter.
Test embed-disabled videos, invalid links and blocked autoplay.
```

## Phase 7: Security and quality review (new conversation)
```
Act as a senior reviewer who did not write this code. Do not edit files yet.
Check the whole project against sections 10 and 12 of the spec: authorization on every
route and channel, validation, rate limits, XSS, CSRF, CORS, SSRF, secrets,
dependency audit, slow queries, accessibility.
List findings by severity with file and line, and how to reproduce each one.
After my approval, fix them one by one, each with a test.
```

## Phase 8: Deployment
```
Plan Phase 8 only, following section 11. Ask me for my server, domain and email provider
first. Write deployment scripts, Nginx and Supervisor configs, backup and restore steps,
and docs/DEPLOY.md. Explain every command. Do not run anything on the server
without my approval.
```

## When something breaks
```
Bug: [what happens]. Expected: [what should happen]. Steps: [1, 2, 3]. Error: [paste].
Reproduce it first with a failing test, explain the cause, then make the smallest fix.
```

## End of every phase
```
Run all tests, lint and build. Compare the work with this phase's requirements and list
anything missing or untested. Give me steps to check it by hand. Commit, but do not push.
```

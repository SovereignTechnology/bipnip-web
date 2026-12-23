# Security Policy

`bipnip-web` is the browser client of [bipnip](https://github.com/SovereignTechnology/bipnip): the
RoboSats UI with bipnip's agent/coordinator talks. Keys and node access live in the bipnip agent,
but the client still handles the Garage Key, coordinator-supplied URLs, PGP/chat state and all
rendered content, so a cross-site scripting or link/URL-handling flaw is in scope.

## Supported Versions

Security fixes land on `main` and ship in the next release. Older commits and forks do not receive
backports. Status: **W0** (nothing here is ready for real funds).

## Reporting a Vulnerability

**Do not open a public issue.** Report it privately, either on GitHub (Security tab, then
[Report a vulnerability](https://github.com/SovereignTechnology/bipnip-web/security/advisories/new))
or by email to <services@sovtech.pro>, with:

- the issue and its impact;
- steps to reproduce, or a proof of concept;
- the affected commit/version;
- any suggested remediation.

You should get an acknowledgement within 7 days. Please allow a reasonable window for a fix and
release before public disclosure; reporters are credited unless they ask not to be.

## Scope

In scope: `src/`, `static/`, `templates/`, the webpack configs, `Dockerfile`/`entrypoint.sh`, and
the dependency/lockfile surface.

Out of scope: coordinator/agent implementations (report to those repositories), vulnerabilities in
third-party packages that are not reachable through this client (report upstream, but tell us if we
are exploitable), and bugs inherited unchanged from upstream RoboSats (report to RoboSats; we merge
their frontend subtree and can carry the fix too).

## What CI enforces

`.github/workflows/security.yml` runs `npm ci --ignore-scripts`, `npm run typecheck`,
`npm run lint` and Jest (`npm test -- --ci`), gitleaks with `.gitleaks.toml`, and CodeQL
`javascript-typescript`. Dependabot watches npm and GitHub Actions.

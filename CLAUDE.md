# Project rules

## Documentation is part of every change
Before calling a change done, update every document it affects, in place. Add a new document only when none fits.

| If the change touches | Update |
|---|---|
| What a tool does or how it looks | `docs/USER_GUIDE.md`, `docs/FEATURES.md`, the tool's own doc (e.g. `docs/SQL_QUERY.md`) |
| Data stored or sent, sign-in, third-party services | `docs/PRIVACY_POLICY.md` (and tell the user to paste it into the hashnode page) |
| Manifest permissions or hosts | `docs/PERMISSIONS.md`, `docs/STORE_PUBLISHING.md` section 5, `docs/PRIVACY_POLICY.md` |
| Build, packaging, store rules | `docs/BUILD_AND_PACKAGING.md`, `docs/STORE_PUBLISHING.md` |
| Behaviour that can fail or has limits | `docs/TROUBLESHOOTING.md`, `docs/KNOWN_LIMITATIONS.md` |
| New tool or test coverage | `docs/FEATURE_MATRIX.md`, `docs/MANUAL_TESTING.md`, `docs/TEST_RESULTS.md` |
| Version | `package.json`, `public/manifest.json`, `README.md`, `docs/USER_GUIDE.md` |

## Git
Commit and push on `master` with the user's own git identity (rameelkhan). No new branches, no Claude author or co-author lines.

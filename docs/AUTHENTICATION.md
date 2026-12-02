# Authentication

PPSC never asks for, stores or transmits passwords, client secrets or other users' credentials.

## Strategy 1 – Browser session (default)
- Requests run inside an open, signed-in Dataverse tab of the **same origin** (content-script world, `credentials: 'include'`).
- Dataverse authorises them with your existing session, so your security roles, field security and server validation apply unchanged.
- Having access to the CRM page does not mean every endpoint is allowed. Dataverse still authorises each call, and errors (401/403) are shown with guidance.
- If no tab of the environment is open, the worker attempts a direct request. If that fails (cookie policy, expired session), PPSC asks you to open or refresh a tab of the environment.
- A redirect to `login.microsoftonline.com` is reported as an expired session (401).

## Strategy 2 – Microsoft Entra ID (OAuth 2.0 authorization code + PKCE), optional
Use when you want console requests without an open CRM tab.
1. Register an app in Entra ID (public client): add a **Single-page application** redirect URI equal to the value shown in PPSC → Environments → Edit → Authentication (`https://<extension-id>.chromiumapp.org/ppsc`).
2. API permissions: **Dynamics CRM → user_impersonation** (delegated). Grant consent as required by your tenant.
3. In PPSC, set the environment's authentication to *Microsoft Entra ID*, enter the Application (client) ID and tenant, save, then **Sign in**.

Details: `chrome.identity.launchWebAuthFlow`, S256 code challenge, `state` check, scope `<org>/user_impersonation offline_access openid profile`. Tokens are stored in `chrome.storage.session` (memory only, not readable by content scripts), refreshed silently, never returned to UI pages, and never written to logs. Sign out clears them. A browser restart clears them.

## Identity shown in the UI
- **Authenticated user**: the result of `WhoAmI` sent with `identity: 'authenticated'` plus the `systemuser` lookup.
- **Impersonated user**: shown only after Dataverse confirmed it (see PERMISSIONS.md). It applies to PPSC Web API requests only.

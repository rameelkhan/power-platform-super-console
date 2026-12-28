import { describe, expect, it, vi } from 'vitest';
import { buildConnectionString, describeConnection, parseConnectionString, splitConnectionString, DEFAULT_PUBLIC_CLIENT_ID } from '../src/shared/services/connection/ConnectionString';
import { TempAuth, discoverAuthority, needsInteractive } from '../src/background/tempAuth';
import { MOVER_TABLES, websiteFilterFetchXml } from '../src/shared/services/portal/PortalMoverService';
import { isRenderableWebFile, mimeForFile, translateHtml, translateText, CREATE_SPECS, isCreatable, CLONEABLE } from '../src/shared/services/portal/PortalAuthoring';

const ORG = 'https://contoso.crm.dynamics.com';
const TENANT = '11111111-2222-3333-4444-555555555555';
const APP = '22222222-3333-4444-5555-666666666666';
const WEBSITE = 'aaaaaaaa-0000-0000-0000-000000000001';

describe('connection string', () => {
  it('parses client id + secret and keeps the secret out of the description', () => {
    const c = parseConnectionString(`AuthType=ClientSecret;Url=${ORG};ClientId=${APP};ClientSecret=s3;cr"et`.replace('s3;cr"et', '"s3;cr""et"'));
    expect(c).toMatchObject({ kind: 'client-secret', url: ORG, clientId: APP, clientSecret: 's3;cr"et' });
    expect(describeConnection(c)).not.toContain('s3');
  });

  it('parses user + password, and a user without password as interactive', () => {
    expect(parseConnectionString(`AuthType=OAuth;Url=${ORG};Username=a@contoso.com;Password=p@ss`)).toMatchObject({ kind: 'user-password', username: 'a@contoso.com', password: 'p@ss', clientId: DEFAULT_PUBLIC_CLIENT_ID });
    expect(parseConnectionString(`Url=${ORG};Username=a@contoso.com`).kind).toBe('interactive');
  });

  it('is case-insensitive, accepts a bare host and rejects bad input', () => {
    expect(parseConnectionString(`authtype=clientsecret; url=contoso.crm.dynamics.com ;clientid=${APP};clientsecret=x`).url).toBe(ORG);
    expect(() => parseConnectionString('')).toThrow(/Enter a connection string/);
    expect(() => parseConnectionString('AuthType=OAuth;Username=a@b.com')).toThrow(/Url/);
    expect(() => parseConnectionString(`Url=https://example.com;Username=a`)).toThrow(/Dataverse/);
    expect(() => parseConnectionString(`AuthType=Certificate;Url=${ORG};Username=a`)).toThrow(/not supported/);
    expect(() => parseConnectionString(`AuthType=ClientSecret;Url=${ORG};ClientId=${APP}`)).toThrow(/ClientSecret/);
    expect(() => parseConnectionString(`AuthType=ClientSecret;Url=${ORG};ClientId=nope;ClientSecret=x`)).toThrow(/GUID/);
  });

  it('round-trips through the field builder', () => {
    const cs = buildConnectionString({ kind: 'client-secret', url: ORG, clientId: APP, clientSecret: 'a;b' });
    expect(splitConnectionString(cs).clientsecret).toBe('a;b');
    expect(parseConnectionString(buildConnectionString({ kind: 'user-password', url: ORG, username: 'u@c.com', password: 'p w' })).password).toBe('p w');
  });
});

function mockFetch(handlers: { token?: (body: URLSearchParams) => { status?: number; json: unknown }; device?: () => unknown }) {
  const calls: { url: string; body?: URLSearchParams; credentials?: string }[] = [];
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? new URLSearchParams(String(init.body)) : undefined;
    calls.push({ url, body, credentials: init?.credentials });
    if (url.includes('/api/data/')) return new Response('', { status: 401, headers: { 'www-authenticate': `Bearer authorization_uri=https://login.microsoftonline.com/${TENANT}/oauth2/authorize, resource_id=${ORG}` } });
    if (url.endsWith('/devicecode')) return new Response(JSON.stringify(handlers.device?.() ?? { device_code: 'DC', user_code: 'ABCD-EFGH', verification_uri: 'https://microsoft.com/devicelogin', expires_in: 900, interval: 5 }), { status: 200 });
    const r = handlers.token!(body!);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  });
  return { f: f as unknown as typeof fetch, calls };
}

const jwt = (claims: Record<string, unknown>) => `x.${btoa(JSON.stringify(claims))}.y`;

describe('temporary connection auth (service worker)', () => {
  it('finds the tenant from the org challenge', async () => {
    const { f } = mockFetch({});
    expect(await discoverAuthority(ORG, f)).toEqual({ authority: 'https://login.microsoftonline.com', tenant: TENANT });
  });

  it('client id + secret → client-credentials token, no cookies, secret never in the state', async () => {
    const { f, calls } = mockFetch({ token: () => ({ json: { access_token: 'AT1', expires_in: 3600 } }) });
    const s = await TempAuth.start(`AuthType=ClientSecret;Url=${ORG};ClientId=${APP};ClientSecret=topsecret`, { ownerTabId: 7 }, f);
    expect(s.status).toBe('connected');
    expect(JSON.stringify(s)).not.toContain('topsecret');
    const tokenCall = calls.find((c) => c.body?.get('grant_type'));
    expect(tokenCall!.body!.get('grant_type')).toBe('client_credentials');
    expect(tokenCall!.body!.get('scope')).toBe(`${ORG}/.default`);
    expect(tokenCall!.url).toContain(`/${TENANT}/oauth2/v2.0/token`);
    expect(calls.every((c) => c.credentials === 'omit')).toBe(true); // never touches the browser's cookies
    expect(await TempAuth.token(s.id, f)).toBe('AT1');
  });

  it('user + password uses the password grant when the account allows it', async () => {
    const { f } = mockFetch({ token: (b) => ({ json: { access_token: 'AT2', refresh_token: 'RT', id_token: jwt({ preferred_username: 'a@contoso.com' }), expires_in: 3600, _grant: b.get('grant_type') } }) });
    const s = await TempAuth.start(`AuthType=OAuth;Url=${ORG};Username=a@contoso.com;Password=pw`, {}, f);
    expect(s).toMatchObject({ status: 'connected', account: 'a@contoso.com' });
  });

  it('falls back to the device-code sign-in when MFA blocks the password grant, then completes', async () => {
    let polls = 0;
    const { f } = mockFetch({
      token: (b) => {
        if (b.get('grant_type') === 'password') return { status: 400, json: { error: 'invalid_grant', error_description: 'AADSTS50076: Due to a configuration change made by your administrator, you must use multi-factor authentication.\r\nTrace' } };
        polls++;
        return polls < 2 ? { status: 400, json: { error: 'authorization_pending' } } : { json: { access_token: 'AT3', refresh_token: 'RT3', expires_in: 3600, id_token: jwt({ preferred_username: 'a@contoso.com' }) } };
      },
    });
    const s = await TempAuth.start(`AuthType=OAuth;Url=${ORG};Username=a@contoso.com;Password=pw`, {}, f);
    expect(s.status).toBe('pending');
    expect(s.deviceCode?.userCode).toBe('ABCD-EFGH');
    expect(s.fellBackBecause).toMatch(/MFA|multi-factor/i);
    expect((await TempAuth.poll(s.id, f)).status).toBe('pending');
    const done = await TempAuth.poll(s.id, f);
    expect(done).toMatchObject({ status: 'connected', account: 'a@contoso.com' });
    expect(await TempAuth.token(s.id, f)).toBe('AT3');
  });

  it('a wrong password is an error, not a silent fall-back', async () => {
    const { f } = mockFetch({ token: () => ({ status: 400, json: { error: 'invalid_grant', error_description: 'AADSTS50126: Error validating credentials due to invalid username or password.' } }) });
    await expect(TempAuth.start(`AuthType=OAuth;Url=${ORG};Username=a@contoso.com;Password=bad`, {}, f)).rejects.toThrow(/AADSTS50126|invalid username or password/i);
    expect(needsInteractive({ aadsts: '50126' })).toBe(false);
    expect(needsInteractive({ aadsts: '50158' })).toBe(true);
  });

  it('switches to the code sign-in when Microsoft refuses the password from an extension, and explains a refused secret', async () => {
    const refuse = { status: 400, json: { error: 'invalid_request', error_description: "AADSTS9002326: Cross-origin token redemption is permitted only for the 'Single-Page Application' client-type." } };
    const { f } = mockFetch({ token: () => refuse });
    expect(await TempAuth.start(`AuthType=OAuth;Url=${ORG};Username=a@contoso.com;Password=pw`, {}, f)).toMatchObject({ status: 'pending', deviceCode: { userCode: 'ABCD-EFGH' } });
    await expect(TempAuth.start(`AuthType=ClientSecret;Url=${ORG};ClientId=${APP};ClientSecret=topsecret`, {}, f)).rejects.toThrow(/user name only.*AADSTS9002326/);
    await expect(TempAuth.start(`AuthType=ClientSecret;Url=${ORG};ClientId=${APP};ClientSecret=topsecret`, {}, f)).rejects.not.toThrow(/topsecret/);
  });

  it('a user name without a password goes straight to the device-code sign-in', async () => {
    const { f, calls } = mockFetch({ token: () => ({ json: {} }) });
    const s = await TempAuth.start(`AuthType=OAuth;Url=${ORG};Username=a@contoso.com`, {}, f);
    expect(s.status).toBe('pending');
    expect(calls.some((c) => c.body?.get('grant_type') === 'password')).toBe(false);
    expect(calls.find((c) => c.url.endsWith('/devicecode'))!.body!.get('login_hint')).toBe('a@contoso.com');
  });

  it('ends when cleared, when its tab closes, and renews an expired token', async () => {
    let n = 0;
    const { f } = mockFetch({ token: () => ({ json: { access_token: `AT${++n}`, expires_in: 1 } }) });
    const a = await TempAuth.start(`AuthType=ClientSecret;Url=${ORG};ClientId=${APP};ClientSecret=x`, { ownerTabId: 11 }, f);
    expect(await TempAuth.token(a.id, f)).toBe('AT2'); // expires_in 1s is inside the renewal margin → fresh token
    await TempAuth.clearForTab(11);
    expect(await TempAuth.token(a.id, f)).toBeNull();
    const b = await TempAuth.start(`AuthType=ClientSecret;Url=${ORG};ClientId=${APP};ClientSecret=x`, { ownerTabId: 12 }, f);
    await TempAuth.clear(b.id);
    expect(await TempAuth.state(b.id)).toBeNull();
    const c = await TempAuth.start(`AuthType=ClientSecret;Url=${ORG};ClientId=${APP};ClientSecret=x`, {}, f);
    await TempAuth.clear();
    expect(await TempAuth.state(c.id)).toBeNull();
  });
});

describe('portal records mover', () => {
  it('filters a direct table by website', () => {
    const def = MOVER_TABLES.find((d) => d.suffix === 'webpage')!;
    const xml = websiteFilterFetchXml('mspp', def, WEBSITE, 'mspp_webpage', 'mspp_webpageid');
    expect(xml).toContain('<entity name="mspp_webpage">');
    expect(xml).toContain(`attribute="mspp_websiteid" operator="eq" value="${WEBSITE}"`);
  });

  it('reaches the website through parents for tables without a website column', () => {
    const def = MOVER_TABLES.find((d) => d.suffix === 'webformmetadata')!;
    const xml = websiteFilterFetchXml('adx', def, WEBSITE, 'adx_webformmetadata', 'adx_webformmetadataid');
    expect(xml).toContain('<link-entity name="adx_webformstep" from="adx_webformstepid" to="adx_webformstepid" link-type="inner"><link-entity name="adx_webform" from="adx_webformid" to="adx_webformid" link-type="inner">');
    expect(xml).toContain(`attribute="adx_websiteid" operator="eq" value="${WEBSITE}"`);
  });

  it('matches the website table by its own id', () => {
    const xml = websiteFilterFetchXml('adx', MOVER_TABLES[0], WEBSITE, 'adx_website', 'adx_websiteid');
    expect(xml).toContain(`attribute="adx_websiteid" operator="eq" value="${WEBSITE}"`);
    expect(xml).not.toContain('link-entity');
  });

  it('lists tables parents-first', () => {
    const order = MOVER_TABLES.map((d) => d.suffix);
    for (const [child, parent] of [['webpage', 'pagetemplate'], ['pagetemplate', 'webtemplate'], ['weblink', 'weblinkset'], ['webformstep', 'webform'], ['webformmetadata', 'webformstep'], ['entityformmetadata', 'entityform']]) {
      expect(order.indexOf(child)).toBeGreaterThan(order.indexOf(parent));
    }
    expect(order[0]).toBe('website');
  });
});

describe('portal code editor additions', () => {
  it('renders only css, js and txt web files', () => {
    expect(isRenderableWebFile('site.css')).toBe(true);
    expect(isRenderableWebFile('app.JS')).toBe(true);
    expect(isRenderableWebFile('notes.txt')).toBe(true);
    for (const f of ['logo.png', 'font.woff2', 'data.json', 'page.html', 'doc.pdf', 'x.svg']) expect(isRenderableWebFile(f)).toBe(false);
    expect(mimeForFile('a.css')).toBe('text/css');
    expect(mimeForFile('a.unknown', 'x/y')).toBe('x/y');
  });

  it('can create every component except basic and advanced form startup scripts', () => {
    expect(isCreatable('entityform')).toBe(false);
    expect(isCreatable('webformstep')).toBe(false);
    expect(isCreatable('entitylist')).toBe(false); // lists: startup script only
    for (const k of ['webtemplate', 'webpage', 'webfile', 'contentsnippet', 'sitesetting']) expect(isCreatable(k)).toBe(true);
    expect(Object.keys(CREATE_SPECS).sort()).toEqual(['contentsnippet', 'sitesetting', 'webfile', 'webpage', 'webtemplate']);
    expect([...CLONEABLE].sort()).toEqual(['contentsnippet', 'sitesetting', 'webtemplate']);
  });

  it('translates text but never Liquid tags, markup or scripts', async () => {
    const tr = async (t: string) => `«${t}»`;
    expect(await translateText('Hello {{ user.name }}, welcome {% if x %}back{% endif %}', tr)).toBe('«Hello» {{ user.name }}«, welcome» {% if x %}«back»{% endif %}');
    const html = await translateHtml('<p class="a">Hello <b>world</b></p><script>var x = "keep";</script><a href="/x">Go</a>', tr);
    expect(html).toContain('<p class="a">«Hello» <b>«world»</b></p>');
    expect(html).toContain('var x = "keep";');
    expect(html).toContain('<a href="/x">«Go»</a>');
  });
});

describe('mover date filter', () => {
  it('adds created-on / modified-on conditions (inclusive) to every table except the website', () => {
    const page = MOVER_TABLES.find((d) => d.suffix === 'webpage')!;
    const xml = websiteFilterFetchXml('mspp', page, WEBSITE, 'mspp_webpage', 'mspp_webpageid', { dates: { field: 'createdon', from: '2026-01-01', to: '2026-02-01' }, attrs: ['mspp_name', 'createdon'] });
    expect(xml).toContain('attribute="createdon" operator="on-or-after" value="2026-01-01"');
    expect(xml).toContain('attribute="createdon" operator="on-or-before" value="2026-02-01"');
    expect(xml).toContain('<attribute name="mspp_name" />');
    expect(websiteFilterFetchXml('mspp', MOVER_TABLES[0], WEBSITE, 'mspp_website', 'mspp_websiteid', { dates: { field: 'modifiedon', from: '2026-01-01' } })).not.toContain('modifiedon');
  });

  it('applies the date range on the child of a parent-joined table too', () => {
    const meta = MOVER_TABLES.find((d) => d.suffix === 'weblink')!;
    const xml = websiteFilterFetchXml('adx', meta, WEBSITE, 'adx_weblink', 'adx_weblinkid', { dates: { field: 'modifiedon', to: '2026-03-01' } });
    expect(xml).toContain('attribute="modifiedon" operator="on-or-before"');
    expect(xml).toContain('<link-entity name="adx_weblinkset"');
  });
});

import { PortalMover } from '../src/shared/services/portal/PortalMoverService';
import { makeClient, makeEnv, MockTransport, json } from './helpers';

describe('mover against tables with different columns', () => {
  it('falls back to created-on when a table has no modified-on, and finds parent lookups from metadata', async () => {
    const t = new MockTransport((r) => {
      const u = decodeURIComponent(r.url);
      if (u.includes('/Attributes')) return json({ value: [{ LogicalName: 'mspp_name', AttributeType: 'String' }, { LogicalName: 'createdon', AttributeType: 'DateTime' }] });
      if (u.includes('ManyToOneRelationships')) return json({ value: [{ SchemaName: 'x', ReferencedEntity: 'mspp_entityform', ReferencingAttribute: 'mspp_entityform' }] });
      return json({ value: [] });
    });
    const c = makeClient(makeEnv(), t);
    expect((await PortalMover.effectiveDates(c, 'mspp', 'mspp_webpage', { field: 'modifiedon', from: '2026-01-01' }))).toMatchObject({ dates: { field: 'createdon' }, note: expect.stringContaining('using createdon') });
    const def = MOVER_TABLES.find((d) => d.suffix === 'entityformmetadata')!;
    expect(await PortalMover.resolveHops(c, 'mspp', def)).toEqual([{ lookup: 'mspp_entityform', table: 'mspp_entityform' }]);
  });
});

describe('prefixed date columns', () => {
  it('prefers mspp_modifiedon / mspp_createdon over the system columns', async () => {
    const t = new MockTransport((r) => (decodeURIComponent(r.url).includes('/Attributes') ? json({ value: ['mspp_name', 'mspp_createdon', 'mspp_modifiedon', 'createdon', 'modifiedon'].map((n) => ({ LogicalName: n, AttributeType: 'DateTime' })) }) : json({ value: [] })));
    const c = makeClient(makeEnv(), t);
    expect(await PortalMover.effectiveDates(c, 'mspp', 'mspp_webtemplate', { field: 'modifiedon', from: '2026-01-01' })).toEqual({ dates: { field: 'mspp_modifiedon', from: '2026-01-01' } });
    expect(PortalMover.dateColumn(new Set(['createdon']), 'adx', 'createdon')).toBe('createdon');
  });
});

import { groupSites, mergeComponents, describeSources } from '../src/shared/services/portal/PortalSites';
import { previewKind } from '../src/shared/services/portal/PortalAuthoring';
import { COMPONENTS, ENHANCED_WEBFILE } from '../src/shared/services/portal/PortalService';

describe('one site across data models', () => {
  it('groups same-named sites and serves each component from the model that offers it', () => {
    const groups = groupSites([
      { model: 'mspp', id: 'm1', name: 'Contoso' },
      { model: 'enhanced', id: 'e1', name: 'contoso ' },
      { model: 'adx', id: 'a1', name: 'Fabrikam' },
    ]);
    expect(groups.map((g) => g.name)).toEqual(['Contoso', 'Fabrikam']);
    expect(groups[0].members.map((m) => m.model)).toEqual(['enhanced', 'mspp']); // enhanced first
    const std = COMPONENTS.filter((c) => ['webtemplate', 'webfile', 'sitesetting'].includes(c.key));
    const entries = mergeComponents([{ member: groups[0].members[1], comps: std }, { member: groups[0].members[0], comps: [ENHANCED_WEBFILE] }]);
    expect(entries.map((e) => [e.def.key, e.model])).toEqual([['webtemplate', 'mspp'], ['webfile', 'enhanced'], ['sitesetting', 'mspp']]);
    expect(entries.find((e) => e.def.key === 'webfile')!.also).toMatchObject({ model: 'mspp', websiteId: 'm1', def: { table: 'webfile' } }); // standard web files are listed too
    expect(describeSources(entries)).toContain('enhanced model');
    expect(describeSources(entries)).toContain('standard model (mspp_)');
  });

  it('knows which files can be shown', () => {
    expect([previewKind('logo.PNG'), previewKind('favicon.ico'), previewKind('hero.svg'), previewKind('a.mp4'), previewKind('a.mp3'), previewKind('f.woff2'), previewKind('d.pdf'), previewKind('x.zip')]).toEqual(['image', 'image', 'image', 'video', 'audio', 'font', 'pdf', 'none']);
    expect(previewKind(undefined, 'image/png')).toBe('image');
  });
});

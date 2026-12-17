import { describe, expect, it } from 'vitest';
import { ReadOnlyWebResourceError, WebResourceService, readOnlyReason } from '../src/shared/services/WebResourceService';
import { MockTransport, json, makeClient, makeEnv } from './helpers';

describe('web resources that must never be edited', () => {
  it('locks managed, Microsoft-generated and non-customizable resources', () => {
    expect(readOnlyReason({ name: 'new_/app.js', ismanaged: true })).toMatch(/managed/);
    for (const n of ['msdyn_/Form.js', 'mscrm_/x.js', 'Microsoft.Crm.Foo.js', 'msft_/a.js', 'ms_/b.js', 'cc_MscrmControls.Grid/main.js', 'adx_/portal.js', 'ClientGlobalContext.js.aspx']) expect(readOnlyReason({ name: n }), n).toMatch(/Microsoft/);
    expect(readOnlyReason({ name: 'new_/app.js', iscustomizable: { Value: false } })).toMatch(/not customizable/);
  });

  it('leaves your own unmanaged code editable', () => {
    for (const n of ['new_/app.js', 'contoso_/forms/account.js', 'abc_/mscrm_helper.js', 'myms_/x.js']) expect(readOnlyReason({ name: n, ismanaged: false, iscustomizable: { Value: true } }), n).toBeUndefined();
  });

  it('the service refuses to save or publish a locked resource, whatever the screen does', async () => {
    const ID = 'aaaaaaaa-0000-0000-0000-000000000001';
    const t = new MockTransport(() => json({ webresourceid: ID, name: 'msdyn_/Form.js', webresourcetype: 3, ismanaged: true, content: btoa('x') }));
    const c = makeClient(makeEnv(), t);
    await expect(WebResourceService.save(c, ID, 'hacked')).rejects.toBeInstanceOf(ReadOnlyWebResourceError);
    await expect(WebResourceService.publish(c, [ID])).rejects.toBeInstanceOf(ReadOnlyWebResourceError);
    expect(t.calls.some((x) => x.method === 'PATCH' || x.method === 'POST')).toBe(false);
  });
});

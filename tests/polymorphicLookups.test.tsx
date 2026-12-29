import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MockTransport, dvError, header, json, makeClient, makeEnv } from './helpers';
import { MetadataService } from '../src/shared/services/MetadataService';
import { PolymorphicLookupService, suggestRelationshipName, validateNewLookup, type LookupColumn } from '../src/shared/services/PolymorphicLookupService';
import { useAppStore } from '../src/ui/state/appStore';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { FEATURE_MAP } from '../src/ui/features/registry';
import PolymorphicLookupManager from '../src/ui/features/polymorphicLookups/PolymorphicLookupManager';

const env = makeEnv();
beforeEach(() => MetadataService.clearCache());

const ENTITIES = { value: ['new_media', 'new_book', 'new_audio', 'new_video', 'account'].map((n, i) => ({ MetadataId: `e${i}`, LogicalName: n, EntitySetName: `${n}s`, PrimaryIdAttribute: `${n}id`, PrimaryNameAttribute: 'new_name', ObjectTypeCode: 10000 + i })) };

/** MOCKED metadata server holding one table's lookup columns and N:1 relationships. */
function server(opts: { deleteFails?: boolean } = {}) {
  const attrs = [
    { LogicalName: 'new_mediaref', SchemaName: 'new_MediaRef', AttributeType: 'Lookup', DisplayName: { UserLocalizedLabel: { Label: 'Media' } }, RequiredLevel: { Value: 'None' }, IsCustomAttribute: true, IsManaged: false },
    { LogicalName: 'new_accountid', SchemaName: 'new_AccountId', AttributeType: 'Lookup', IsCustomAttribute: true, IsManaged: false },
    { LogicalName: 'ownerid', SchemaName: 'OwnerId', AttributeType: 'Owner', IsCustomAttribute: false },
    { LogicalName: 'new_mediarefname', SchemaName: 'new_MediaRefName', AttributeType: 'String', AttributeOf: 'new_mediaref' },
  ];
  const rels = [
    { MetadataId: 'r1', SchemaName: 'new_media_book', ReferencedEntity: 'new_book', ReferencingAttribute: 'new_mediaref', ReferencingEntityNavigationPropertyName: 'new_MediaRef_new_book', CascadeConfiguration: { Delete: 'RemoveLink' } },
    { MetadataId: 'r2', SchemaName: 'new_media_audio', ReferencedEntity: 'new_audio', ReferencingAttribute: 'new_mediaref', ReferencingEntityNavigationPropertyName: 'new_MediaRef_new_audio', CascadeConfiguration: { Delete: 'RemoveLink' } },
    { MetadataId: 'r3', SchemaName: 'new_media_account', ReferencedEntity: 'account', ReferencingAttribute: 'new_accountid', ReferencingEntityNavigationPropertyName: 'new_accountid' },
    { MetadataId: 'r4', SchemaName: 'owner_new_media', ReferencedEntity: 'owner', ReferencingAttribute: 'ownerid', IsManaged: true },
  ];
  const t = new MockTransport((r) => {
    const url = decodeURIComponent(r.url);
    if (r.method === 'GET' && /EntityDefinitions\?/.test(url)) return json(ENTITIES);
    if (r.method === 'GET' && url.includes('/Attributes?')) return json({ value: attrs.filter((a) => ['Lookup', 'Customer', 'Owner'].includes(a.AttributeType) || a.AttributeOf) });
    if (r.method === 'GET' && url.includes('ManyToOneRelationships')) return json({ value: rels });
    if (r.method === 'GET' && url.includes('RelationshipDefinitions?')) return json({ value: rels.map((x) => ({ SchemaName: x.SchemaName })) });
    if (r.method === 'GET' && url.includes('LookupAttributeMetadata')) return json({ '@odata.context': 'x', '@odata.type': '#Microsoft.Dynamics.CRM.LookupAttributeMetadata', LogicalName: 'new_mediaref', Targets: ['new_book', 'new_audio'], DisplayName: { LocalizedLabels: [{ Label: 'Media', LanguageCode: 1033 }] }, RequiredLevel: { Value: 'None', CanBeChanged: true } });
    if (r.method === 'GET' && url.includes("Attributes(LogicalName='new_mediaref')?")) return attrs.some((a) => a.LogicalName === 'new_mediaref') ? json({ MetadataId: 'a1' }) : dvError(404, 'gone');
    if (r.method === 'POST' && url.endsWith('/RelationshipDefinitions')) {
      const b = JSON.parse(r.bodyText!);
      rels.push({ MetadataId: 'r9', SchemaName: b.SchemaName, ReferencedEntity: b.ReferencedEntity, ReferencingAttribute: b.Lookup.SchemaName.toLowerCase(), ReferencingEntityNavigationPropertyName: `${b.Lookup.SchemaName}_${b.ReferencedEntity}`, CascadeConfiguration: { Delete: b.CascadeConfiguration.Delete } });
      return { status: 204 };
    }
    if (r.method === 'DELETE' && url.includes('RelationshipDefinitions(')) {
      if (opts.deleteFails) return dvError(400, 'The relationship is used by a form.');
      const id = url.match(/RelationshipDefinitions\(([^)]+)\)/)![1];
      const i = rels.findIndex((x) => x.MetadataId === id);
      if (i >= 0) rels.splice(i, 1);
      if (!rels.some((x) => x.ReferencingAttribute === 'new_mediaref')) attrs.splice(attrs.findIndex((a) => a.LogicalName === 'new_mediaref'), 1);
      return { status: 204 };
    }
    if (r.method === 'POST' && url.endsWith('/CreatePolymorphicLookupAttribute')) return json({ AttributeId: 'aid', RelationshipIds: ['x', 'y'] });
    if (r.method === 'PUT' || r.url.includes('PublishXml')) return { status: 204 };
    if (r.url.includes('GetValidReferencedEntities')) return json({ EntityNames: ['new_video', 'new_book', 'new_audio', 'account'] });
    if (r.url.includes('solutions')) return json({ value: [{ uniquename: 'Media', friendlyname: 'Media', publisherid: { customizationprefix: 'new' } }, { uniquename: 'Justice', friendlyname: 'Justice', publisherid: { customizationprefix: 'moj' } }] });
    if (r.url.includes('CanBeReferenc')) return json({ CanBeReferenced: true, CanBeReferencing: true });
    return json({ value: [] });
  });
  return { t, attrs, rels, c: makeClient(env, t) };
}

describe('PolymorphicLookupService (mocked)', () => {
  it('lists lookups with their referenced tables and marks system / owner lookups read-only', async () => {
    const { c } = server();
    const list = await PolymorphicLookupService.listLookups(c, 'new_media');
    expect(list.map((l) => l.logicalName)).toEqual(['new_mediaref', 'ownerid', 'new_accountid']);
    const media = list[0];
    expect(media).toMatchObject({ isPolymorphic: true, editable: true });
    expect(media.targets.map((t) => t.referencedEntity)).toEqual(['new_audio', 'new_book']);
    expect(list.find((l) => l.logicalName === 'ownerid')).toMatchObject({ editable: false });
    expect(list.find((l) => l.logicalName === 'new_accountid')).toMatchObject({ isPolymorphic: false, editable: true });
  });

  it('adds a table to an existing lookup via RelationshipDefinitions with Lookup.SchemaName and verifies it', async () => {
    const { c, t } = server();
    const media = (await PolymorphicLookupService.listLookups(c, 'new_media'))[0];
    const added = await PolymorphicLookupService.addTarget(c, 'new_media', media, { entity: 'new_video', relationshipSchemaName: 'new_media_video', cascadeDelete: 'Restrict' }, { solution: 'Media' });
    expect(added.referencedEntity).toBe('new_video');
    const post = t.calls.find((x) => x.method === 'POST' && x.url.endsWith('/RelationshipDefinitions'))!;
    const body = JSON.parse(post.bodyText!);
    expect(body).toMatchObject({ '@odata.type': 'Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata', ReferencedEntity: 'new_video', ReferencedAttribute: 'new_videoid', ReferencingEntity: 'new_media', CascadeConfiguration: { Delete: 'Restrict' } });
    expect(body.Lookup).toMatchObject({ SchemaName: 'new_MediaRef', AttributeType: 'Lookup' });
    expect(header(post, 'MSCRM.SolutionUniqueName')).toBe('Media');
  });

  it('removes a table by relationship MetadataId, refuses the last table and managed relationships', async () => {
    const { c, t } = server();
    const media = (await PolymorphicLookupService.listLookups(c, 'new_media'))[0];
    await PolymorphicLookupService.removeTarget(c, 'new_media', media, media.targets[0]);
    expect(t.calls.find((x) => x.method === 'DELETE')!.url).toContain('RelationshipDefinitions(r2)');
    const single = (await PolymorphicLookupService.listLookups(c, 'new_media')).find((l) => l.logicalName === 'new_mediaref')!;
    await expect(PolymorphicLookupService.removeTarget(c, 'new_media', single, single.targets[0])).rejects.toThrow(/last table/);
    const managed: LookupColumn = { ...media, targets: [{ ...media.targets[0], isManaged: true }, media.targets[1]] };
    await expect(PolymorphicLookupService.removeTarget(c, 'new_media', managed, managed.targets[0])).rejects.toThrow(/managed/);
  });

  it('surfaces dependency errors from Dataverse', async () => {
    const { c } = server({ deleteFails: true });
    const media = (await PolymorphicLookupService.listLookups(c, 'new_media'))[0];
    await expect(PolymorphicLookupService.removeTarget(c, 'new_media', media, media.targets[0])).rejects.toThrow(/used by a form/);
  });

  it('creates a multi-table lookup with CreatePolymorphicLookupAttribute', async () => {
    const { c, t } = server();
    await PolymorphicLookupService.create(c, {
      table: 'new_media', schemaName: 'new_Item', displayName: 'Item', description: 'Any item', requiredLevel: 'Recommended', solution: 'Media',
      targets: [{ entity: 'new_book', relationshipSchemaName: 'new_media_book_item', cascadeDelete: 'RemoveLink' }, { entity: 'new_video', relationshipSchemaName: 'new_media_video_item', cascadeDelete: 'Restrict' }],
    });
    const body = JSON.parse(t.calls.find((x) => x.url.endsWith('/CreatePolymorphicLookupAttribute'))!.bodyText!);
    expect(body.OneToManyRelationships).toEqual([
      expect.objectContaining({ SchemaName: 'new_media_book_item', ReferencedEntity: 'new_book', ReferencingEntity: 'new_media', CascadeConfiguration: expect.objectContaining({ Delete: 'RemoveLink' }) }),
      expect.objectContaining({ SchemaName: 'new_media_video_item', ReferencedEntity: 'new_video', CascadeConfiguration: expect.objectContaining({ Delete: 'Restrict' }) }),
    ]);
    expect(body.Lookup).toMatchObject({ '@odata.type': 'Microsoft.Dynamics.CRM.ComplexLookupAttributeMetadata', SchemaName: 'new_Item', AttributeType: 'Lookup', RequiredLevel: { Value: 'Recommended' } });
    expect(body.Lookup.DisplayName.LocalizedLabels[0]).toMatchObject({ Label: 'Item', LanguageCode: 1033 });
    expect(body.SolutionUniqueName).toBe('Media');
  });

  it('edits display name / description / required level with a full-definition PUT and merge labels', async () => {
    const { c, t } = server();
    await PolymorphicLookupService.updateLookup(c, 'new_media', 'new_mediaref', { displayName: 'Media item', requiredLevel: 'ApplicationRequired' });
    const put = t.calls.find((x) => x.method === 'PUT')!;
    expect(put.url).toContain("Attributes(LogicalName='new_mediaref')");
    expect(header(put, 'MSCRM.MergeLabels')).toBe('true');
    const body = JSON.parse(put.bodyText!);
    expect(body).not.toHaveProperty('@odata.context');
    expect(body.Targets).toEqual(['new_book', 'new_audio']);
    expect(body.DisplayName.LocalizedLabels[0].Label).toBe('Media item');
    expect(body.RequiredLevel).toEqual({ Value: 'ApplicationRequired', CanBeChanged: true });
  });

  it('deletes the whole column by removing every relationship', async () => {
    const { c, t, attrs } = server();
    const media = (await PolymorphicLookupService.listLookups(c, 'new_media'))[0];
    await PolymorphicLookupService.deleteLookup(c, 'new_media', media);
    expect(t.calls.filter((x) => x.method === 'DELETE').map((x) => x.url.match(/\(([^)]+)\)$/)?.[1])).toEqual(['r2', 'r1']);
    expect(attrs.some((a) => a.LogicalName === 'new_mediaref')).toBe(false);
    const owner = (await PolymorphicLookupService.listLookups(c, 'new_media')).find((l) => l.logicalName === 'ownerid')!;
    await expect(PolymorphicLookupService.deleteLookup(c, 'new_media', owner)).rejects.toThrow();
  });

  it('validates new lookup definitions before sending anything', () => {
    const ok = validateNewLookup({ table: 'new_media', schemaName: 'new_Item', displayName: 'Item', targets: [{ entity: 'a', relationshipSchemaName: 'new_r1', cascadeDelete: 'RemoveLink' }, { entity: 'b', relationshipSchemaName: 'new_r2', cascadeDelete: 'Restrict' }] }, 'new', { attributes: [], relationships: [] });
    expect(ok).toEqual([]);
    const bad = validateNewLookup({ table: 'new_media', schemaName: 'xx_Item', displayName: '', targets: [{ entity: 'a', relationshipSchemaName: 'new_r1', cascadeDelete: 'Cascade' }, { entity: 'a', relationshipSchemaName: 'new_r1', cascadeDelete: 'RemoveLink' }] }, 'new', { attributes: [], relationships: [] });
    const msgs = bad.map((i) => i.message).join(' | ');
    expect(msgs).toMatch(/publisher prefix/);
    expect(msgs).toMatch(/Display name/);
    expect(msgs).toMatch(/listed twice/);
    expect(msgs).toMatch(/already exists/);
    expect(msgs).toMatch(/Cascade delete/);
    expect(validateNewLookup({ table: 'new_media', schemaName: 'new_mediaref', displayName: 'x', targets: [] }, 'new', { attributes: ['new_mediaref'], relationships: [] }).map((i) => i.field)).toEqual(['schemaName', 'targets']);
  });

  it('asks for a solution when there is no prefix', () => {
    expect(validateNewLookup({ table: 'new_media', schemaName: '_Item', displayName: 'Item', targets: [] }, '', { attributes: [], relationships: [] }).map((i) => i.field)).toEqual(['solution']);
  });

  it('suggests unique relationship names', () => {
    expect(suggestRelationshipName('new', 'new_media', 'new_book', 'new_MediaRef')).toBe('new_media_book_mediaref');
    expect(suggestRelationshipName('new', 'new_media', 'new_book', 'new_MediaRef', new Set(['new_media_book_mediaref']))).toBe('new_media_book_mediaref2');
  });
});

describe('Polymorphic Lookup Manager UI (jsdom, mocked)', () => {
  it('is registered and shows lookups with their tables', async () => {
    expect(FEATURE_MAP.get('polymorphic-lookups')?.category).toBe('Metadata');
    const { t } = server();
    (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
      if (msg.type === 'dv.fetch') {
        const r = await t.send(msg.envUrl, msg.request);
        return { ok: true, data: r };
      }
      if (msg.type === 'page.context') return { ok: true, data: { tabId: 1, url: env.url, origin: env.url, isCrmPage: true, hasXrm: true } };
      return { ok: true, data: true };
    });
    await StorageService.set(StorageKeys.environments, [env]);
    await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
    await act(async () => { await useAppStore.getState().init('console'); });
    render(<PolymorphicLookupManager params={{ entity: 'new_media' }} />);
    await waitFor(() => expect(screen.getByText('new_mediaref')).toBeInTheDocument());
    expect(screen.getByText('2 tables')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByText('new_mediaref')); });
    expect(screen.getByText('new_media_book')).toBeInTheDocument();
    expect(screen.getByText('Add a table to this lookup')).toBeInTheDocument();
    // The prefix comes only from the solution: nothing can be added before one is chosen.
    expect(screen.queryByLabelText('Prefix')).toBeNull();
    fireEvent.change(screen.getByLabelText('Referenced table'), { target: { value: 'new_video' } });
    expect(screen.getByRole('button', { name: 'Add table' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Solution'), { target: { value: 'Justice' } });
    expect(screen.getByTestId('name-prefix')).toHaveTextContent('moj_');
    expect(screen.getByLabelText('Relationship schema name')).toHaveValue('media_video_mediaref');
    expect(screen.getByRole('button', { name: 'Add table' })).toBeEnabled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /New multi-table lookup/ })); });
    expect(screen.getByText(/New multi-table lookup on/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Case Item' } });
    for (const v of ['new_book', 'account']) {
      fireEvent.change(screen.getByLabelText('Referenced table'), { target: { value: v } });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    }
    fireEvent.change(screen.getByLabelText('Relationship for account'), { target: { value: 'my_link' } });
    // Edited names follow another solution too.
    fireEvent.change(screen.getByLabelText('Solution'), { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Create lookup' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Solution'), { target: { value: 'Media' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create lookup' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Create lookup' })).at(-1)!);
    await waitFor(() => expect(t.calls.some((c) => c.url.endsWith('/CreatePolymorphicLookupAttribute'))).toBe(true));
    const body = t.calls.find((c) => c.url.endsWith('/CreatePolymorphicLookupAttribute'))!.bodyText!;
    expect(JSON.parse(body)).toMatchObject({ SolutionUniqueName: 'Media', Lookup: { SchemaName: 'new_CaseItem' } });
    expect(body).toContain('"new_media_book_caseitem"');
    expect(body).toContain('"new_my_link"');
  });
});

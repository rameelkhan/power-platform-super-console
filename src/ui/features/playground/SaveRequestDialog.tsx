import * as React from 'react';
import type { ApiCollection, ApiFolder, ApiRequestDefinition } from '../../../shared/types/collections';
import { Dialog } from '../../components/Dialog';
import { Button, Field, Input, Select } from '../../components/ui/primitives';

export interface SaveTarget {
  name: string;
  /** Empty: create `newCollection`. */
  collectionId: string;
  /** Empty: the top level of the collection. */
  folderId: string;
  newCollection: string;
  /** Save as a new request instead of replacing the open one. */
  copy: boolean;
}

const folderOptions = (folders: ApiFolder[], path = ''): { id: string; label: string }[] =>
  folders.flatMap((f) => [{ id: f.id, label: `${path}${f.name}` }, ...folderOptions(f.folders, `${path}${f.name} / `)]);

export function SaveRequestDialog({ collections, request, copy, onClose, onSave }: { collections: ApiCollection[]; request: ApiRequestDefinition; copy: boolean; onClose: () => void; onSave: (t: SaveTarget) => Promise<void> }) {
  const [name, setName] = React.useState(copy ? `${request.name} (copy)` : request.name === 'New request' ? `${request.method} ${request.url.split('?')[0]}` : request.name);
  const [collectionId, setCollectionId] = React.useState(collections[0]?.id ?? '');
  const [folderId, setFolderId] = React.useState('');
  const [newCollection, setNewCollection] = React.useState('My collection');
  const [busy, setBusy] = React.useState(false);
  const folders = folderOptions(collections.find((c) => c.id === collectionId)?.folders ?? []);
  const ready = !!name.trim() && (!!collectionId || !!newCollection.trim());
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await onSave({ name: name.trim(), collectionId, folderId, newCollection: newCollection.trim(), copy });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={copy ? 'Save a copy' : 'Save to collection'} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!ready || busy} onClick={() => void submit()}>Save request</Button></>}>
      <div className="space-y-3">
        <Field label="Request name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-label="Request name" /></Field>
        <Field label="Collection">
          <Select value={collectionId} onChange={(e) => { setCollectionId(e.target.value); setFolderId(''); }} aria-label="Collection">
            {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="">New collection…</option>
          </Select>
        </Field>
        {!collectionId && <Field label="New collection name"><Input value={newCollection} onChange={(e) => setNewCollection(e.target.value)} aria-label="New collection name" /></Field>}
        {folders.length > 0 && (
          <Field label="Folder">
            <Select value={folderId} onChange={(e) => setFolderId(e.target.value)} aria-label="Folder">
              <option value="">Top level</option>
              {folders.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </Select>
          </Field>
        )}
      </div>
    </Dialog>
  );
}

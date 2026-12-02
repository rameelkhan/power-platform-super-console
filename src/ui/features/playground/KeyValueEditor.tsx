import { Plus, Trash2 } from 'lucide-react';
import type { KeyValue } from '../../../shared/types/collections';
import { newId } from '../../../shared/utils/guid';
import { Button, Checkbox, Input } from '../../components/ui/primitives';

export function KeyValueEditor({ items, onChange, keyPlaceholder = 'Key', valuePlaceholder = 'Value', allowSecret }: { items: KeyValue[]; onChange: (v: KeyValue[]) => void; keyPlaceholder?: string; valuePlaceholder?: string; allowSecret?: boolean }) {
  const update = (id: string, patch: Partial<KeyValue>) => onChange(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  return (
    <div className="space-y-1">
      {items.map((i) => (
        <div key={i.id} className="flex items-center gap-1.5">
          <Checkbox checked={i.enabled} onChange={(v) => update(i.id, { enabled: v })} />
          <Input className="h-7 w-1/3 font-mono text-xs" value={i.key} placeholder={keyPlaceholder} onChange={(e) => update(i.id, { key: e.target.value })} />
          <Input className="h-7 flex-1 font-mono text-xs" type={i.secret ? 'password' : 'text'} value={i.value} placeholder={valuePlaceholder} onChange={(e) => update(i.id, { value: e.target.value })} />
          {allowSecret && <Checkbox checked={!!i.secret} onChange={(v) => update(i.id, { secret: v })} label={<span className="text-[11px]">secret</span>} />}
          <Button size="iconSm" variant="ghost" onClick={() => onChange(items.filter((x) => x.id !== i.id))} aria-label="Remove"><Trash2 /></Button>
        </div>
      ))}
      <Button size="xs" variant="ghost" onClick={() => onChange([...items, { id: newId(), key: '', value: '', enabled: true }])}><Plus /> Add</Button>
      {allowSecret && <div className="text-[11px] text-muted-foreground">Secret values are held in session memory only (never written to disk or exported).</div>}
    </div>
  );
}

import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { setTransport } from '../src/shared/services/clientFactory';
import { useAppStore } from '../src/ui/state/appStore';
import SqlQuery from '../src/ui/features/sql/SqlQuery';
import { MockTransport, json, makeEnv } from './helpers';

vi.mock('../src/ui/components/editors', () => ({
  CodeEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <textarea aria-label="SQL editor" value={value} onChange={(e) => onChange(e.target.value)} />,
}));

describe('SQL Query screen', () => {
  it('runs a SELECT and shows the results and FetchXML', async () => {
    const env = makeEnv();
    setTransport(new MockTransport((r) => {
      const path = decodeURIComponent(r.url);
      if (path.includes('EntityDefinitions?')) return json({ value: [{ LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name' }] });
      if (/\/Attributes\?\$select=MetadataId/.test(path)) return json({ value: ['name', 'accountnumber'].map((n) => ({ LogicalName: n, AttributeType: 'String', IsValidForRead: true })) });
      if (path.includes('accounts?fetchXml')) return json({ value: [{ name: 'Contoso', accountnumber: 'A-1' }] });
      return json({ value: [] });
    }));
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<SqlQuery />);
    fireEvent.change(screen.getByLabelText('SQL editor'), { target: { value: 'SELECT name, accountnumber FROM account' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Execute$/ })); });
    expect(await screen.findByText('Contoso')).toBeInTheDocument();
    expect(screen.getByText('1 returned')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Generated FetchXML' }));
    expect(screen.getByTestId('fetchxml').textContent).toContain('<attribute name="accountnumber" />');
    useAppStore.setState({ environments: [], activeEnvId: null });
  });
});

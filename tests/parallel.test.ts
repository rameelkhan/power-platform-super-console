import { beforeEach, describe, expect, it } from 'vitest';
import { groupsOf, mapLimit } from '../src/shared/utils/parallel';
import { MetadataService } from '../src/shared/services/MetadataService';
import { UserSecurityService } from '../src/shared/services/security/UserSecurityService';
import { SolutionMoverService } from '../src/shared/services/SolutionMoverService';
import { ChoiceEditService } from '../src/shared/services/ChoiceEditService';
import { TableIconService } from '../src/shared/services/TableIconService';
import { MockTransport, json, makeClient, makeEnv } from './helpers';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

/** A client whose answers take a moment, with the highest number of requests that were open together. */
function slow(answer: (url: string) => unknown) {
  const seen = { running: 0, most: 0, urls: [] as string[] };
  const t = new MockTransport(async (req) => {
    const url = decodeURIComponent(req.url);
    seen.urls.push(url); seen.most = Math.max(seen.most, ++seen.running);
    await wait(3); seen.running--;
    return json(answer(url));
  });
  return { client: makeClient(makeEnv(), t as never) as never, seen };
}

describe('reading in parallel', () => {
  beforeEach(() => MetadataService.clearCache());
  it('keeps the order, never runs more than the limit, and makes groups', async () => {
    let running = 0; let most = 0;
    const out = await mapLimit([5, 1, 4, 2, 3], async (n, i) => { most = Math.max(most, ++running); await wait(n * 2); running--; return `${i}:${n}`; }, 2);
    expect([out, most]).toEqual([['0:5', '1:1', '2:4', '3:2', '4:3'], 2]);
    expect(await mapLimit([], async () => 1)).toEqual([]);
    expect(groupsOf([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
  it('passes on an error and starts nothing new after it', async () => {
    const started: number[] = [];
    await expect(mapLimit([1, 2, 3, 4, 5, 6], async (n) => { started.push(n); await wait(1); if (n === 1) throw new Error('no'); await wait(5); }, 2)).rejects.toThrow('no');
    await wait(20);
    expect(started).toEqual([1, 2]);
  });
  it('reads the roles of a user\'s teams together and names the right team', async () => {
    const { client, seen } = slow((url) => {
      if (url.includes('teammembership_association')) return { value: Array.from({ length: 12 }, (_, i) => ({ teamid: id(i + 1), name: `Team ${i + 1}` })) };
      const team = url.match(/\/teams\(([^)]+)\)/)?.[1];
      return { value: team ? [{ roleid: team.replace(/^0/, '9'), name: `Role of ${Number(team.slice(-12))}` }] : [] };
    });
    const { grants } = await UserSecurityService.userAccess(client, { id: id(500) }).catch((e) => { throw e; });
    expect(grants).toHaveLength(12);
    expect(grants.every((g) => g.via !== 'direct' && g.role.name === `Role of ${g.via.team.name.slice(5)}`)).toBe(true);
    expect([seen.most > 1, seen.most <= 6]).toEqual([true, true]);
  });
  it('names the parts of a large solution without flooding the environment', async () => {
    const types = [26, 60, 61, 29, 92, 20];
    const { client, seen } = slow((url) => {
      if (url.includes('msdyn_')) return { value: [] };
      if (url.includes('/solutioncomponents?')) return { value: types.flatMap((t, k) => Array.from({ length: 60 }, (_, i) => ({ solutioncomponentid: id(9000 + k * 100 + i), componenttype: t, objectid: id(k * 100 + i + 1), rootcomponentbehavior: 0 }))) };
      const col = url.match(/\$select=(\w+),(\w+)/);
      return { value: [...url.matchAll(/eq (0000\S+)/g)].map((m) => ({ [col![1]]: m[1], [col![2]]: `N${m[1].slice(-4)}` })) };
    });
    const list = await SolutionMoverService.components(client, id(1));
    const named = list.filter((c) => c.name);
    expect(named.length).toBeGreaterThanOrEqual(240);
    expect(named.every((c) => c.name === `N${c.objectId.slice(-4)}`)).toBe(true);
    expect([seen.most > 1, seen.most <= 10]).toEqual([true, true]);
  });
  it('counts the use of a choice per column and value, in order', async () => {
    const { client, seen } = slow((url) => ({ '@odata.count': Number(url.match(/t(\d+)s\?/)![1]), value: [] }));
    const cols = Array.from({ length: 8 }, (_, i) => ({ table: `t${i}`, column: 'c', entitySet: `t${i}s`, idColumn: `t${i}id` }));
    const out = await ChoiceEditService.usage(client, cols as never, [1, 2]);
    expect(out.map((u) => [u.column, u.value, u.count])).toEqual(cols.flatMap((c, i) => [[`${c.table}.c`, 1, i], [`${c.table}.c`, 2, i]]));
    expect(seen.most).toBeLessThanOrEqual(6);
  });
  it('reads all icon pictures', async () => {
    const { client, seen } = slow((url) => ({ value: [...url.matchAll(/name eq '([^']+)'/g)].map((m) => ({ name: m[1], content: 'eA==' })) }));
    const names = Array.from({ length: 50 }, (_, i) => `new_/i${i}.svg`);
    expect(Object.keys(await TableIconService.pictures(client, names)).sort()).toEqual([...names].sort());
    expect([seen.urls.length, seen.most]).toEqual([4, 4]);
  });
});

/** SQL compatibility matrix shown in the tool. Keep docs/SQL_QUERY.md in step with it. */

export type SupportLevel = 'Supported' | 'Partially supported' | 'Not supported' | 'Planned';
export interface CompatibilityRow { feature: string; level: SupportLevel; via: 'FetchXML' | 'Web API' | 'Metadata API' | 'Client side' | '—'; notes?: string }

export const SQL_COMPATIBILITY: CompatibilityRow[] = [
  { feature: 'SELECT columns, SELECT *, table and column aliases', level: 'Supported', via: 'FetchXML', notes: 'With joins, * on a joined table is expanded to its columns.' },
  { feature: 'WHERE with AND / OR / NOT and parentheses', level: 'Supported', via: 'FetchXML', notes: 'Max 500 conditions and joins.' },
  { feature: '= <> != < > <= >=', level: 'Supported', via: 'FetchXML', notes: '<> excludes NULL, as in SQL. A date without time using = means the whole day.' },
  { feature: 'IS [NOT] NULL, [NOT] IN, [NOT] BETWEEN, [NOT] LIKE', level: 'Supported', via: 'FetchXML' },
  { feature: "FETCH_OP(column, 'operator', values…)", level: 'Supported', via: 'FetchXML', notes: 'PPSC extension for operators SQL has no word for, e.g. last-x-days, eq-userid. Cannot be negated.' },
  { feature: 'ORDER BY ASC / DESC', level: 'Partially supported', via: 'FetchXML', notes: 'Choices and lookups sort by label.' },
  { feature: 'TOP / LIMIT', level: 'Supported', via: 'FetchXML', notes: 'Above 5,000 rows results are paged.' },
  { feature: 'DISTINCT', level: 'Supported', via: 'FetchXML' },
  { feature: 'INNER JOIN, LEFT JOIN', level: 'Partially supported', via: 'FetchXML', notes: 'One column equality per ON (plus filters on the joined table), max 15.' },
  { feature: 'COUNT, SUM, AVG, MIN, MAX', level: 'Partially supported', via: 'FetchXML', notes: 'Max 50,000 rows aggregated; MIN / MAX on numbers and dates only.' },
  { feature: 'GROUP BY, YEAR / QUARTER / MONTH / WEEK / DAY', level: 'Partially supported', via: 'FetchXML', notes: 'Date parts group only; no other functions.' },
  { feature: 'INSERT … VALUES (multiple rows)', level: 'Supported', via: 'Web API', notes: 'POST per row, max 500 rows.' },
  { feature: 'UPDATE … SET literal WHERE', level: 'Supported', via: 'Web API', notes: 'PATCH per record, max 5,000.' },
  { feature: 'DELETE FROM … WHERE', level: 'Supported', via: 'Web API', notes: 'DELETE per record, max 5,000.' },
  { feature: 'Metadata: metadata.entity / attribute / relationship', level: 'Partially supported', via: 'Metadata API', notes: 'WHERE, ORDER BY, TOP only; attribute and relationship need entitylogicalname = …' },
  { feature: 'Choice labels and Yes/No labels as values', level: 'Supported', via: 'Client side' },
  { feature: 'Column-to-column comparison in WHERE', level: 'Planned', via: 'FetchXML', notes: 'FetchXML valueof (same row) is available in FetchXML Builder.' },
  { feature: 'Bypass custom business logic / suppress Power Automate flows (checkboxes)', level: 'Supported', via: 'Web API', notes: 'INSERT, UPDATE and DELETE. Bypass needs the prvBypassCustomBusinessLogic privilege.' },
  { feature: 'Transactional INSERT / UPDATE / DELETE ("One transaction")', level: 'Partially supported', via: 'Web API', notes: '$batch change set: all or nothing, up to 1,000 records, one statement. No BEGIN / COMMIT.' },
  { feature: 'HAVING, OFFSET, UNION / EXCEPT / INTERSECT', level: 'Not supported', via: '—' },
  { feature: 'Subqueries, EXISTS, CTEs, CASE, functions, arithmetic', level: 'Not supported', via: '—' },
  { feature: 'RIGHT / FULL / CROSS JOIN', level: 'Not supported', via: '—' },
  { feature: 'UPDATE / DELETE with FROM or JOIN, INSERT … SELECT', level: 'Not supported', via: '—' },
  { feature: 'DDL, scripting, stored procedures, multiple statements', level: 'Not supported', via: '—' },
];

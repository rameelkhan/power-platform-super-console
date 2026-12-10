import { lazy } from 'react';
import {
  Activity, ArrowRightLeft, Braces, Bug, Network, GitFork, Copy, Database, FileCode2, FileSearch, Fingerprint, History, Languages, List, ListTree, Send, Server, Settings,
  Eraser, FilePlus2, ScanSearch, ShieldAlert, Zap, ShieldCheck, ShieldPlus, Stethoscope, Tags, Type, UserCheck, Variable, Wand2,
} from 'lucide-react';
import type { FeatureDefinition } from './types';

/**
 * Every PPSC tool, used by the console sidebar, workspace tabs, Ctrl+K search
 * and the popup quick actions. Components are lazy-loaded per tool.
 */
const ALL_FEATURES: FeatureDefinition[] = [
  { id: 'impersonation', title: 'Impersonation Manager', description: 'Act on behalf of another user for PPSC API requests (CallerObjectId).', category: 'Environment & Identity', icon: UserCheck, keywords: ['impersonate', 'callerobjectid', 'delegate', 'user'], component: lazy(() => import('./impersonation/ImpersonationManager')), popup: true },
  { id: 'environments', title: 'Environments', description: 'Detected and saved environments, auth and colours.', category: 'Environment & Identity', icon: Server, keywords: ['org', 'connection', 'dev', 'prod'], component: lazy(() => import('./environments/EnvironmentsManager')) },
  { id: 'copy-id', title: 'Copy ID', description: 'Record, user, business unit, organization and other GUIDs.', category: 'Record & Form', icon: Fingerprint, keywords: ['guid', 'record id', 'user id'], component: lazy(() => import('./quick/CopyIds')), popup: true },
  { id: 'open-record', title: 'Open Record by ID', description: 'Open any record by table + GUID.', category: 'Record & Form', icon: FileSearch, keywords: ['navigate', 'guid'], component: lazy(() => import('./quick/OpenRecord')), popup: true },
  { id: 'open-list', title: 'Open List', description: 'Open a table list or system view.', category: 'Record & Form', icon: List, keywords: ['view', 'grid', 'navigate'], component: lazy(() => import('./quick/OpenList')), popup: true },
  { id: 'all-attributes', title: 'Record Workbench – Inspector & Editor', description: 'Edit a record through its form layout or through every attribute, with test-data filling, metadata-driven editors and execution control.', category: 'Record & Form', icon: Database, keywords: ['fields', 'columns', 'values', 'edit', 'bypass', 'inspector', 'workbench', 'all attributes', 'form data filler', 'test data', 'fill'], component: lazy(() => import('./recordInspector/RecordInspector')), popup: true },
  { id: 'form-inspector', title: 'Form Inspector', description: 'Inspect form context, controls, process, libraries and security (read-only).', category: 'Record & Form', icon: ScanSearch, keywords: ['inspect', 'form', 'controls', 'xrm', 'formcontext', 'libraries'], component: lazy(() => import('./formInspector/FormInspector')), popup: true },
  { id: 'god-mode', title: 'GOD Mode', description: 'Show all fields, make all optional and enable all on the current form (client-side, restorable).', category: 'Record & Form', icon: Zap, keywords: ['god', 'unlock', 'show hidden', 'required', 'editable', 'enable fields'], component: lazy(() => import('./godMode/GodMode')), popup: true },
  { id: 'logical-name-display', title: 'Logical Names (Toggle)', description: 'Temporarily show logical names on the live form.', category: 'Record & Form', icon: Type, keywords: ['labels', 'toggle', 'schema'], component: lazy(() => import('./logicalNames/LogicalNameDisplayMode')), popup: true },
  { id: 'record-editor', title: 'Create / Update Record', description: 'Create a new record or update an existing one with metadata-driven field editors.', category: 'Record & Form', icon: FilePlus2, keywords: ['create', 'new record', 'insert', 'update', 'edit record', 'save', 'post', 'patch'], component: lazy(() => import('./recordEditor/CreateUpdateRecord')), popup: true },
  { id: 'record-cloner', title: 'Record Cloner', description: 'Clone a record with field selection and preview.', category: 'Record & Form', icon: Copy, keywords: ['duplicate', 'copy record'], component: lazy(() => import('./cloner/RecordCloner')), popup: true },
  { id: 'logical-names', title: 'Logical Names Explorer', description: 'Copy logical names of tables, columns, relationships, forms…', category: 'Metadata', icon: Tags, keywords: ['schema', 'copy logical name', 'entity'], component: lazy(() => import('./logicalNames/LogicalNameExplorer')), popup: true },
  { id: 'option-sets', title: 'Option Set Explorer', description: 'All choices of a table as copyable tables; global choices with values and localized labels.', category: 'Metadata', icon: ListTree, keywords: ['choice', 'picklist', 'optionset', 'option set table', 'copy', 'status reason'], component: lazy(() => import('./optionSets/OptionSetExplorer')), popup: true },
  { id: 'polymorphic-lookups', title: 'Polymorphic Lookup Manager', description: 'Create multi-table lookups; add, remove or edit the tables a lookup references.', category: 'Metadata', icon: GitFork, keywords: ['polymorphic', 'multi-table lookup', 'lookup', 'relationship', 'targets', 'createpolymorphiclookupattribute'], component: lazy(() => import('./polymorphicLookups/PolymorphicLookupManager')) },
  { id: 'translations', title: 'Translation Manager', description: 'Compare, edit, import and export labels across languages.', category: 'Metadata', icon: Languages, keywords: ['localization', 'labels', 'language'], component: lazy(() => import('./translations/TranslationManager')) },
  { id: 'table-automation', title: 'Table Automation Explorer', description: 'Plug-ins, workflows, flows, form scripts, Custom APIs, relationships and dependencies of a table — confirmed vs inferred.', category: 'Metadata', icon: Network, keywords: ['plugin steps', 'workflow', 'power automate', 'flow', 'dependency', 'custom api', 'javascript', 'automation', 'impact analysis'], component: lazy(() => import('./automation/TableAutomationExplorer')) },
  { id: 'access-checker', title: 'Access Checker', description: 'Check a user’s record privileges, access origin and model-driven app access.', category: 'Administration', icon: ShieldCheck, keywords: ['check access', 'privileges', 'security', 'roles', 'app access', 'permissions'], component: lazy(() => import('./accessChecker/AccessChecker')), popup: true },
  { id: 'env-vars', title: 'Environment Variables', description: 'Definitions vs current values; edit, create and delete values.', category: 'Administration', icon: Variable, keywords: ['environmentvariabledefinition', 'config'], component: lazy(() => import('./envVars/EnvironmentVariables')), popup: true },
  { id: 'plugin-traces', title: 'Plugin Trace Logs', description: 'Search, filter and export plug-in trace logs.', category: 'Administration', icon: Bug, keywords: ['trace', 'exception', 'plugin'], component: lazy(() => import('./pluginTraces/PluginTraceViewer')), popup: true },
  { id: 'audit-history', title: 'Audit History', description: 'Before/after audit history for records and tables.', category: 'Administration', icon: History, keywords: ['audit', 'changes', 'history'], component: lazy(() => import('./audit/AuditHistory')) },
  { id: 'audit-admin', title: 'Audit Administration', description: 'Audit configuration, bulk review, analysis and supported deletion.', category: 'Administration', icon: ShieldAlert, keywords: ['audit', 'retention', 'compliance'], component: lazy(() => import('./audit/AuditAdmin')) },
  { id: 'auditing-manager', title: 'Auditing Manager', description: 'Enable or disable auditing for tables and individual columns, with bulk actions and verification.', category: 'Administration', icon: ShieldPlus, keywords: ['audit', 'auditing', 'isauditenabled', 'enable audit', 'disable audit', 'columns'], component: lazy(() => import('./auditing/AuditingManager')) },
  { id: 'data-migrator', title: 'Data Migrator', description: 'Migrate records between environments (direct or via versioned JSON) with lookup mapping and GUID strategies.', category: 'Data', icon: ArrowRightLeft, keywords: ['migration', 'migrate', 'copy data', 'export', 'import', 'json', 'fetchxml', 'environment to environment'], component: lazy(() => import('./migrator/DataMigrator')) },
  { id: 'constant-generator', title: 'Dataverse Constant Generator', description: 'Generate JavaScript / C# constants for tables, columns, choices and relationships — per table or per solution, with ZIP export.', category: 'Development', icon: Braces, keywords: ['constants', 'codegen', 'generate', 'logical names', 'plugin', 'enum', 'optionset', 'solution', 'c#', 'zip'], component: lazy(() => import('./constants/ConstantGenerator')) },
  { id: 'fetchxml-builder', title: 'FetchXML Builder', description: 'Build, validate, run and page FetchXML; export results; save and organise queries.', category: 'Development', icon: FileCode2, keywords: ['fetchxml', 'query', 'fetch', 'aggregate', 'link-entity', 'paging', 'test query'], component: lazy(() => import('./fetchxml/FetchXmlBuilder')) },
  { id: 'javascript', title: 'JavaScript Manager', description: 'Edit, diff, preview and publish web resources.', category: 'Development', icon: FileCode2, keywords: ['web resource', 'js', 'monaco', 'publish'], component: lazy(() => import('./javascript/JavaScriptManager')) },
  { id: 'playground', title: 'Web API Playground', description: 'Postman-style Dataverse Web API client with collections.', category: 'API', icon: Send, keywords: ['api', 'odata', 'postman', 'request', 'http'], component: lazy(() => import('./playground/Playground')), popup: true },
  { id: 'clear-site-data', title: 'Clear Cookies & Cache', description: 'Remove cookies and cached data for Dataverse environments to load changes faster.', category: 'Development', icon: Eraser, keywords: ['cookies', 'cache', 'clear', 'reload', 'hard refresh', 'indexeddb'], component: lazy(() => import('./siteData/ClearSiteData')), popup: true },
  { id: 'diagnostics', title: 'Connection Diagnostics', description: 'Test every request path to Dataverse (timing, status, errors).', category: 'System', icon: Stethoscope, keywords: ['slow', 'whoami', 'connection', 'debug', 'troubleshoot'], component: lazy(() => import('./diagnostics/ConnectionDiagnostics')), popup: true },
  { id: 'operations', title: 'Operation Log', description: 'Locally logged PPSC operations and Record Inspector updates.', category: 'System', icon: Activity, keywords: ['log', 'history'], component: lazy(() => import('./settings/OperationLog')) },
  { id: 'settings', title: 'Settings', description: 'Theme, read-only mode, shortcuts and configuration export.', category: 'System', icon: Settings, keywords: ['preferences', 'theme', 'shortcuts'], component: lazy(() => import('./settings/SettingsPanel')) },
];

/** Tools are always listed alphabetically (sidebar, home page, popup, Ctrl+K). */
export const FEATURES: FeatureDefinition[] = [...ALL_FEATURES].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));

export const FEATURE_MAP = new Map(FEATURES.map((f) => [f.id, f]));

/**
 * Retired tool ids that still resolve (saved favourites, workspace tabs, popup tiles) but are not
 * listed in menus: they were merged into the Record Workbench ('all-attributes').
 */
export const ALIAS_FEATURES: FeatureDefinition[] = [
  { id: 'form-filler', title: 'Record Workbench – Test Data', description: 'Fill the form with realistic test data; generate PDF/TXT files (now part of the Record Workbench).', category: 'Record & Form', icon: Wand2, keywords: [], component: lazy(() => import('./recordInspector/FormFillerAlias')), popup: true },
];
for (const a of ALIAS_FEATURES) FEATURE_MAP.set(a.id, a);
/** Sections keep their workflow order; tools inside each section are alphabetical. */
const CATEGORY_ORDER: FeatureDefinition['category'][] = ['Environment & Identity', 'Record & Form', 'Metadata', 'Administration', 'Data', 'Development', 'API', 'System'];
export const CATEGORIES = CATEGORY_ORDER.filter((c) => FEATURES.some((f) => f.category === c));

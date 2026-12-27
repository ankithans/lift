import type { PaginationOptions, PaginationResult } from 'convex/server';
import type { Id, TableNames } from '../_generated/dataModel';
import type { DatabaseReader } from '../_generated/server';

type Row = { _id: Id<TableNames> } & Record<string, unknown>;
type Rows = {
  take(n: number): Promise<Row[]>;
  paginate(opts: PaginationOptions): Promise<PaginationResult<Row>>;
};
type Finder = (db: DatabaseReader, userId: Id<'users'>) => Rows;

export const OWNED = {
  profiles: (db, u) => db.query('profiles').withIndex('by_userId', (q) => q.eq('userId', u)),
  exercises: (db, u) => db.query('exercises').withIndex('by_userId_and_name', (q) => q.eq('userId', u)),
  programs: (db, u) => db.query('programs').withIndex('by_userId', (q) => q.eq('userId', u)),
  programDays: (db, u) => db.query('programDays').withIndex('by_userId', (q) => q.eq('userId', u)),
  programExercises: (db, u) => db.query('programExercises').withIndex('by_userId', (q) => q.eq('userId', u)),
  workouts: (db, u) => db.query('workouts').withIndex('by_userId_and_startedAt', (q) => q.eq('userId', u)),
  workoutExercises: (db, u) => db.query('workoutExercises').withIndex('by_userId', (q) => q.eq('userId', u)),
  sets: (db, u) => db.query('sets').withIndex('by_userId_and_doneAt', (q) => q.eq('userId', u)),
  exerciseStats: (db, u) => db.query('exerciseStats').withIndex('by_userId_and_exerciseId', (q) => q.eq('userId', u)),
  bodyMetrics: (db, u) =>
    db.query('bodyMetrics').withIndex('by_userId_and_kind_and_measuredAt', (q) => q.eq('userId', u)),
  bodyMetricTargets: (db, u) => db.query('bodyMetricTargets').withIndex('by_userId_and_kind', (q) => q.eq('userId', u)),
  progressPhotos: (db, u) => db.query('progressPhotos').withIndex('by_userId_and_date', (q) => q.eq('userId', u)),
  nutritionTargets: (db, u) => db.query('nutritionTargets').withIndex('by_userId', (q) => q.eq('userId', u)),
  nutritionEntries: (db, u) =>
    db.query('nutritionEntries').withIndex('by_userId_and_date_and_loggedAt', (q) => q.eq('userId', u)),
  healthRecords: (db, u) => db.query('healthRecords').withIndex('by_userId_and_date', (q) => q.eq('userId', u)),
  areas: (db, u) => db.query('areas').withIndex('by_userId', (q) => q.eq('userId', u)),
  rhythmBlocks: (db, u) => db.query('rhythmBlocks').withIndex('by_userId', (q) => q.eq('userId', u)),
  planDays: (db, u) => db.query('planDays').withIndex('by_userId_and_date', (q) => q.eq('userId', u)),
  calendarBusy: (db, u) => db.query('calendarBusy').withIndex('by_userId_and_date', (q) => q.eq('userId', u)),
  screenLinks: (db, u) => db.query('screenLinks').withIndex('by_userId', (q) => q.eq('userId', u)),
  screenPresence: (db, u) => db.query('screenPresence').withIndex('by_userId', (q) => q.eq('userId', u)),
  calendarConnections: (db, u) => db.query('calendarConnections').withIndex('by_userId', (q) => q.eq('userId', u)),
  calendarEvents: (db, u) => db.query('calendarEvents').withIndex('by_userId_and_date', (q) => q.eq('userId', u)),
  calendarStates: (db, u) => db.query('calendarStates').withIndex('by_userId', (q) => q.eq('userId', u)),
  whoopConnections: (db, u) => db.query('whoopConnections').withIndex('by_userId', (q) => q.eq('userId', u)),
  whoopStates: (db, u) => db.query('whoopStates').withIndex('by_userId', (q) => q.eq('userId', u)),
  whoopRecords: (db, u) => db.query('whoopRecords').withIndex('by_userId_and_startAt', (q) => q.eq('userId', u)),
  whoopEvents: (db, u) => db.query('whoopEvents').withIndex('by_userId_and_done_and_at', (q) => q.eq('userId', u)),
  musicConnections: (db, u) =>
    db.query('musicConnections').withIndex('by_userId_and_provider', (q) => q.eq('userId', u)),
  musicStates: (db, u) => db.query('musicStates').withIndex('by_userId_and_provider', (q) => q.eq('userId', u)),
  apiTokens: (db, u) => db.query('apiTokens').withIndex('by_userId', (q) => q.eq('userId', u)),
  devicePairings: (db, u) => db.query('devicePairings').withIndex('by_approvedBy', (q) => q.eq('approvedBy', u)),
  notes: (db, u) => db.query('notes').withIndex('by_userId_and_updatedAt', (q) => q.eq('userId', u)),
  noteTerms: (db, u) => db.query('noteTerms').withIndex('by_userId_and_term_and_createdAt', (q) => q.eq('userId', u)),
  items: (db, u) => db.query('items').withIndex('by_userId_and_status_and_occurredAt', (q) => q.eq('userId', u)),
  habits: (db, u) => db.query('habits').withIndex('by_userId_and_order', (q) => q.eq('userId', u)),
  habitCheckins: (db, u) => db.query('habitCheckins').withIndex('by_userId_and_date', (q) => q.eq('userId', u)),
  activity: (db, u) => db.query('activity').withIndex('by_userId_and_at', (q) => q.eq('userId', u)),
  activityChanges: (db, u) => db.query('activityChanges').withIndex('by_userId_and_at', (q) => q.eq('userId', u)),
  restTimers: (db, u) => db.query('restTimers').withIndex('by_userId', (q) => q.eq('userId', u)),
  agentMarks: (db, u) => db.query('agentMarks').withIndex('by_userId_and_day', (q) => q.eq('userId', u)),
  authSessions: (db, u) => db.query('authSessions').withIndex('userId', (q) => q.eq('userId', u)),
  authAccounts: (db, u) => db.query('authAccounts').withIndex('userIdAndProvider', (q) => q.eq('userId', u)),
  moneyLinks: (db, u) => db.query('moneyLinks').withIndex('by_userId_and_provider', (q) => q.eq('userId', u)),
  userKeys: (db, u) => db.query('userKeys').withIndex('by_userId', (q) => q.eq('userId', u)),
  oauthTokens: (db, u) => db.query('oauthTokens').withIndex('by_userId', (q) => q.eq('userId', u)),
  oauthGrants: (db, u) => db.query('oauthGrants').withIndex('by_userId', (q) => q.eq('userId', u)),
  appleGrants: (db, u) => db.query('appleGrants').withIndex('by_userId', (q) => q.eq('userId', u)),
  moneyAccounts: (db, u) => db.query('moneyAccounts').withIndex('by_userId', (q) => q.eq('userId', u)),
  moneyBudgets: (db, u) =>
    db.query('moneyBudgets').withIndex('by_userId_and_categoryKey_and_from', (q) => q.eq('userId', u)),
  moneyCategories: (db, u) => db.query('moneyCategories').withIndex('by_userId_and_key', (q) => q.eq('userId', u)),
  moneyCategoryRules: (db, u) => db.query('moneyCategoryRules').withIndex('by_userId', (q) => q.eq('userId', u)),
  moneyTransactions: (db, u) => db.query('moneyTransactions').withIndex('by_userId_and_date', (q) => q.eq('userId', u)),
  moneyStatementLines: (db, u) => db.query('moneyStatementLines').withIndex('by_userId', (q) => q.eq('userId', u)),
  moneyCapture: (db, u) => db.query('moneyCapture').withIndex('by_userId', (q) => q.eq('userId', u)),
  moneyAlerts: (db, u) => db.query('moneyAlerts').withIndex('by_userId_and_createdAt', (q) => q.eq('userId', u)),
  moneyStatements: (db, u) =>
    db.query('moneyStatements').withIndex('by_userId_and_createdAt', (q) => q.eq('userId', u)),
  partnerLinks: (db, u) => db.query('partnerLinks').withIndex('by_userId_and_partnerId', (q) => q.eq('userId', u)),
  partnerInvites: (db, u) => db.query('partnerInvites').withIndex('by_userId', (q) => q.eq('userId', u)),
  partnerDisplays: (db, u) => db.query('partnerDisplays').withIndex('by_userId', (q) => q.eq('userId', u)),
} satisfies Partial<Record<TableNames, Finder>>;
export type OwnedTable = keyof typeof OWNED;
export const OWNED_TABLES = Object.keys(OWNED) as OwnedTable[];

export const rowsOf = (db: DatabaseReader, table: OwnedTable, userId: Id<'users'>): Rows => OWNED[table](db, userId);

export const CHILD_TABLES = {
  musicCache: 'musicConnections',
  authRefreshTokens: 'authSessions',
  authVerifiers: 'authSessions',
  authVerificationCodes: 'authAccounts',
  authRateLimits: 'users',
  betaSignups: 'users',
} as const satisfies Partial<Record<TableNames, TableNames>>;

export const NOT_EXPORTED: ReadonlySet<TableNames> = new Set<TableNames>([
  'moneyLinks',
  'userKeys',
  'oauthTokens',
  'authRefreshTokens',
  'authVerifiers',
  'authVerificationCodes',
  'authRateLimits',
  'betaSignups',
  'musicCache',
  'noteTerms',
  'agentMarks',
  'restTimers',
]);

export const REDACTED_FIELDS: ReadonlySet<string> = new Set([
  'accessToken',
  'refreshToken',
  'tokenHash',
  'codeHash',
  'secretHash',
  'stateHash',
  'secret',
  'wrapped',
  'token',
  'lease',
  'refreshLease',
]);

import { authTables } from '@convex-dev/auth/server';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { whoopTables } from './whoop/model';
import { musicTables } from './music/model';
import { calendarTables } from './calendar/model';
import { plannerTables } from './planner/model';
import { moneyTables } from './money/model';
import { inboxTables } from './inbox/model';
import { habitTables } from './habits/model';
import { notesTables } from './notes/model';
import { photoTables } from './photos/model';
import { nutritionTables } from './nutrition/model';
import { medicalTables } from './medical/model';
import { partnerTables } from './partners/model';

/**
 * Lift data model.
 *
 * Everything a person owns is scoped by `userId`. The exercise library is
 * shared (userId undefined) with optional per-user custom exercises.
 *
 * Every write goes through the command layer in `convex/core/*` so the app UI,
 * the MCP endpoint and future in-app AI share one set of verbs.
 */

export const muscleRole = v.union(v.literal('primary'), v.literal('secondary'));

export const setKind = v.union(v.literal('working'), v.literal('warmup'), v.literal('drop'), v.literal('failure'));

export const trackingMode = v.union(
  v.literal('weight_reps'), // kg × reps
  v.literal('reps'), // bodyweight reps
  v.literal('duration'), // seconds
  v.literal('weighted_bodyweight'), // added kg × reps
);

export const exerciseKind = v.union(
  v.literal('compound'),
  v.literal('accessory'),
  v.literal('warmup'),
  v.literal('rehab'),
  v.literal('prehab'),
  v.literal('mobility'),
  v.literal('cardio'),
  v.literal('core'),
  v.literal('abs'),
  v.literal('custom'),
);

export const bodyMetricKind = v.union(
  v.literal('weight'),
  v.literal('bodyFat'),
  v.literal('waist'),
  v.literal('chest'),
  v.literal('arm'),
  v.literal('thigh'),
);

export const betaPlatform = v.union(v.literal('ios'), v.literal('android'));
export const betaStatus = v.union(v.literal('waiting'), v.literal('invited'), v.literal('joined'));

export const profileSex = v.union(v.literal('male'), v.literal('female'), v.literal('other'));

export const actor = v.union(v.literal('user'), v.literal('agent'), v.literal('import'), v.literal('system'));

export default defineSchema({
  ...authTables,
  ...whoopTables,
  ...musicTables,
  ...calendarTables,
  ...plannerTables,
  ...moneyTables,
  ...inboxTables,
  ...habitTables,
  ...notesTables,
  ...photoTables,
  ...nutritionTables,
  ...medicalTables,
  ...partnerTables,

  profiles: defineTable({
    userId: v.id('users'),
    displayName: v.optional(v.string()),
    unit: v.union(v.literal('kg'), v.literal('lb')),
    weekStartsOn: v.number(), // 0 = Sunday, 1 = Monday
    timezone: v.optional(v.string()),
    defaultRestSec: v.number(),
    activeProgramId: v.optional(v.id('programs')),
    onboardedAt: v.optional(v.number()),
    bodyweightKg: v.optional(v.number()),
    /** Clock face on Today and on the wall screen (see src/components/plan/ClockFaces.tsx). */
    clockFace: v.optional(v.string()),
    screenFace: v.optional(v.string()),
    goal: v.optional(v.string()),
    goalDescription: v.optional(v.string()),
    birthDate: v.optional(v.string()),
    heightCm: v.optional(v.number()),
    sex: v.optional(profileSex),
  }).index('by_userId', ['userId']),

  exercises: defineTable({
    userId: v.optional(v.id('users')), // undefined = shared library
    slug: v.string(),
    name: v.string(),
    aliases: v.array(v.string()),
    muscles: v.array(v.object({ name: v.string(), group: v.string(), role: muscleRole })),
    primaryGroups: v.array(v.string()),
    secondaryGroups: v.array(v.string()),
    categories: v.array(v.string()), // library filters: "Chest", "Cardio", "Rehab: Knee"…
    equipment: v.array(v.string()),
    kind: exerciseKind,
    movement: v.optional(v.string()),
    tracking: trackingMode,
    unilateral: v.boolean(),
    steps: v.array(v.string()),
    cues: v.array(v.string()),
    tips: v.optional(v.string()),
    videoUrl: v.optional(v.string()),
    thumbnailUrl: v.optional(v.string()),
    defaults: v.object({
      sets: v.number(),
      repLow: v.number(),
      repHigh: v.number(),
      restSec: v.number(),
    }),
    listed: v.boolean(), // visible in the library by default
    searchText: v.string(),
    source: v.string(),
  })
    .index('by_slug', ['slug'])
    .index('by_userId_and_name', ['userId', 'name'])
    .searchIndex('search_text', { searchField: 'searchText', filterFields: ['listed', 'userId'] }),

  exerciseCards: defineTable({
    exerciseId: v.id('exercises'),
    slug: v.string(),
    name: v.string(),
    thumbnailUrl: v.union(v.string(), v.null()),
    primaryGroups: v.array(v.string()),
    secondaryGroups: v.array(v.string()),
    categories: v.array(v.string()),
    equipment: v.array(v.string()),
    tracking: trackingMode,
    unilateral: v.boolean(),
    hasVideo: v.boolean(),
    listed: v.boolean(),
  })
    .index('by_exerciseId', ['exerciseId'])
    .index('by_name', ['name']),

  programs: defineTable({
    userId: v.id('users'),
    name: v.string(),
    goal: v.optional(v.string()),
    level: v.optional(v.string()),
    description: v.optional(v.string()),
    source: v.optional(v.string()),
    archivedAt: v.optional(v.number()),
  }).index('by_userId', ['userId']),

  programDays: defineTable({
    userId: v.id('users'),
    programId: v.id('programs'),
    order: v.number(),
    weekday: v.optional(v.number()), // 0-6, Sunday = 0
    title: v.string(),
    kind: v.union(v.literal('workout'), v.literal('rest')),
    notes: v.optional(v.string()),
    /**
     * Set on a one-off day: it replaces the usual plan on this local date
     * (YYYY-MM-DD) only. One-off days have no weekday and are not part of the
     * weekly template.
     */
    date: v.optional(v.string()),
    /** The weekly day it stands in for (undefined when that weekday had none). */
    baseDayId: v.optional(v.id('programDays')),
  })
    .index('by_programId_and_order', ['programId', 'order'])
    .index('by_programId_and_date_and_order', ['programId', 'date', 'order'])
    .index('by_userId', ['userId']),

  programExercises: defineTable({
    userId: v.id('users'),
    programDayId: v.id('programDays'),
    exerciseId: v.id('exercises'),
    order: v.number(),
    group: v.optional(v.string()), // same group = superset
    sets: v.number(),
    repLow: v.number(),
    repHigh: v.number(),
    restSec: v.number(),
    targetRir: v.optional(v.number()),
    notes: v.optional(v.string()),
  })
    .index('by_programDayId_and_order', ['programDayId', 'order'])
    .index('by_userId', ['userId']),

  workouts: defineTable({
    userId: v.id('users'),
    programDayId: v.optional(v.id('programDays')),
    title: v.string(),
    status: v.union(v.literal('active'), v.literal('completed'), v.literal('discarded')),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    notes: v.optional(v.string()),
    source: actor,
    externalId: v.optional(v.string()),
    stats: v.optional(
      v.object({
        durationSec: v.number(),
        sets: v.number(),
        reps: v.number(),
        volumeKg: v.number(),
        prs: v.number(),
      }),
    ),
    restEndsAt: v.optional(v.number()),
    restTotalSec: v.optional(v.number()),
  })
    .index('by_userId_and_startedAt', ['userId', 'startedAt'])
    .index('by_userId_and_status', ['userId', 'status'])
    .index('by_userId_and_externalId', ['userId', 'externalId']),

  workoutExercises: defineTable({
    userId: v.id('users'),
    workoutId: v.id('workouts'),
    exerciseId: v.id('exercises'),
    order: v.number(),
    group: v.optional(v.string()),
    repLow: v.optional(v.number()),
    repHigh: v.optional(v.number()),
    restSec: v.number(),
    notes: v.optional(v.string()),
  })
    .index('by_workoutId_and_order', ['workoutId', 'order'])
    .index('by_userId', ['userId']),

  sets: defineTable({
    userId: v.id('users'),
    workoutId: v.id('workouts'),
    workoutExerciseId: v.id('workoutExercises'),
    exerciseId: v.id('exercises'),
    order: v.number(),
    kind: setKind,
    weightKg: v.optional(v.number()),
    reps: v.optional(v.number()),
    durationSec: v.optional(v.number()),
    rir: v.optional(v.number()), // reps in reserve: 0 = failure
    done: v.boolean(),
    doneAt: v.optional(v.number()),
    isPr: v.optional(v.boolean()),
  })
    .index('by_workoutExerciseId_and_order', ['workoutExerciseId', 'order'])
    .index('by_workoutId', ['workoutId'])
    .index('by_userId_and_exerciseId_and_doneAt', ['userId', 'exerciseId', 'doneAt'])
    .index('by_userId_and_doneAt', ['userId', 'doneAt']),

  // One row per user × exercise. Cheap "previous" + PR lookups.
  exerciseStats: defineTable({
    userId: v.id('users'),
    exerciseId: v.id('exercises'),
    lastWorkoutId: v.optional(v.id('workouts')),
    lastDoneAt: v.optional(v.number()),
    lastSets: v.array(
      v.object({
        weightKg: v.optional(v.number()),
        reps: v.optional(v.number()),
        durationSec: v.optional(v.number()),
        rir: v.optional(v.number()),
      }),
    ),
    bestE1rmKg: v.optional(v.number()),
    bestScore: v.optional(v.number()),
    bestWeightKg: v.optional(v.number()),
    bestReps: v.optional(v.number()),
    bestSetAt: v.optional(v.number()),
    totalSets: v.number(),
    countedBy: v.optional(v.number()),
  }).index('by_userId_and_exerciseId', ['userId', 'exerciseId']),

  bodyMetrics: defineTable({
    userId: v.id('users'),
    kind: bodyMetricKind,
    value: v.number(),
    unit: v.string(),
    measuredAt: v.number(),
    notes: v.optional(v.string()),
    source: actor,
  }).index('by_userId_and_kind_and_measuredAt', ['userId', 'kind', 'measuredAt']),

  bodyMetricTargets: defineTable({
    userId: v.id('users'),
    kind: bodyMetricKind,
    targetValue: v.number(),
    unit: v.string(),
    targetDate: v.optional(v.string()),
    notes: v.optional(v.string()),
    updatedAt: v.number(),
  }).index('by_userId_and_kind', ['userId', 'kind']),

  // Personal access tokens for MCP / agent tools.
  apiTokens: defineTable({
    userId: v.id('users'),
    name: v.string(),
    tokenHash: v.string(),
    prefix: v.string(),
    scopes: v.array(v.string()),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index('by_tokenHash', ['tokenHash'])
    .index('by_userId', ['userId']),

  userKeys: defineTable({
    userId: v.id('users'),
    wrapped: v.string(),
    createdAt: v.number(),
  }).index('by_userId', ['userId']),

  oauthClients: defineTable({
    clientId: v.string(),
    kind: v.union(v.literal('registered'), v.literal('metadata')),
    name: v.string(),
    redirectUris: v.array(v.string()),
    clientUri: v.optional(v.string()),
    logoUri: v.optional(v.string()),
    authMethod: v.union(v.literal('none'), v.literal('client_secret_post'), v.literal('client_secret_basic')),
    secretHash: v.optional(v.string()),
    fetchedAt: v.optional(v.number()),
  }).index('by_clientId', ['clientId']),

  oauthRequests: defineTable({
    clientId: v.string(),
    redirectUri: v.string(),
    state: v.optional(v.string()),
    codeChallenge: v.string(),
    scopes: v.array(v.string()),
    resource: v.string(),
    createdAt: v.number(),
  }),

  oauthGrants: defineTable({
    userId: v.id('users'),
    clientId: v.string(),
    clientName: v.string(),
    scopes: v.array(v.string()),
    resource: v.string(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index('by_userId', ['userId'])
    .index('by_userId_and_clientId', ['userId', 'clientId']),

  oauthTokens: defineTable({
    tokenHash: v.string(),
    kind: v.union(v.literal('code'), v.literal('access'), v.literal('refresh')),
    grantId: v.id('oauthGrants'),
    userId: v.id('users'),
    clientId: v.string(),
    scopes: v.array(v.string()),
    resource: v.string(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    redirectUri: v.optional(v.string()),
    codeChallenge: v.optional(v.string()),
  })
    .index('by_tokenHash', ['tokenHash'])
    .index('by_grantId', ['grantId'])
    .index('by_userId', ['userId'])
    .index('by_expiresAt', ['expiresAt']),

  // A phone or tablet asking to sign in (the native app): it shows `code`, the person approves it on the web
  // while signed in, and the device collects a fresh API token with `secretHash`'s secret. Short-lived:
  // each row is deleted when claimed or ten minutes after it was made.
  devicePairings: defineTable({
    code: v.string(),
    secretHash: v.string(),
    deviceName: v.string(),
    createdAt: v.number(),
    approvedBy: v.optional(v.id('users')),
    approvedAt: v.optional(v.number()),
  })
    .index('by_code', ['code'])
    .index('by_secretHash', ['secretHash'])
    .index('by_approvedBy', ['approvedBy']),

  signInNonces: defineTable({
    nonceHash: v.string(),
    expiresAt: v.number(),
  })
    .index('by_nonceHash', ['nonceHash'])
    .index('by_expiresAt', ['expiresAt']),

  // Protocol: Apple requires revoking this grant when the account is deleted (App Review 5.1.1(v)).
  appleGrants: defineTable({
    userId: v.id('users'),
    sub: v.string(),
    clientId: v.string(),
    refreshToken: v.string(),
    createdAt: v.number(),
  }).index('by_userId', ['userId']),

  // Audit trail of every command, by whom. Lets agents explain and undo.
  activity: defineTable({
    userId: v.id('users'),
    actor,
    actorName: v.optional(v.string()),
    command: v.string(),
    summary: v.string(),
    at: v.number(),
    kind: v.optional(v.union(v.literal('write'), v.literal('read'), v.literal('undo'))),
    module: v.optional(v.string()),
    touched: v.optional(v.array(v.string())),
    undoable: v.optional(v.boolean()),
    irreversible: v.optional(v.string()),
    undoneAt: v.optional(v.number()),
    undoOf: v.optional(v.id('activity')),
  })
    .index('by_userId_and_at', ['userId', 'at'])
    .index('by_userId_and_actor_and_at', ['userId', 'actor', 'at']),

  activityChanges: defineTable({
    userId: v.id('users'),
    activityId: v.id('activity'),
    table: v.string(),
    docId: v.string(),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    at: v.number(),
  })
    .index('by_activityId', ['activityId'])
    .index('by_userId_and_docId_and_at', ['userId', 'docId', 'at'])
    .index('by_userId_and_at', ['userId', 'at'])
    .index('by_at', ['at']),

  restTimers: defineTable({
    userId: v.id('users'),
    workoutId: v.id('workouts'),
    restEndsAt: v.optional(v.number()),
    restTotalSec: v.optional(v.number()),
  })
    .index('by_workoutId', ['workoutId'])
    .index('by_userId', ['userId']),

  agentMarks: defineTable({
    userId: v.id('users'),
    day: v.number(),
    trimmed: v.optional(v.boolean()),
    entries: v.array(
      v.object({ activityId: v.id('activity'), at: v.number(), by: v.string(), ids: v.array(v.string()) }),
    ),
  })
    .index('by_userId_and_day', ['userId', 'day'])
    .index('by_day', ['day']),

  appliedVersions: defineTable({ name: v.string(), version: v.string() }).index('by_name', ['name']),

  betaSignups: defineTable({
    name: v.string(),
    email: v.string(),
    platform: betaPlatform,
    usesAi: v.boolean(),
    whoop: v.boolean(),
    ref: v.optional(v.string()),
    status: betaStatus,
    invitedAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  }).index('by_email', ['email']),
});

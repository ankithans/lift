/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as account from "../account.js";
import type * as accounts_email from "../accounts/email.js";
import type * as accounts_identity from "../accounts/identity.js";
import type * as activity from "../activity.js";
import type * as agent from "../agent.js";
import type * as auth from "../auth.js";
import type * as beta from "../beta.js";
import type * as calendar from "../calendar.js";
import type * as calendar_google from "../calendar/google.js";
import type * as calendar_model from "../calendar/model.js";
import type * as calendar_render from "../calendar/render.js";
import type * as calendar_trigger from "../calendar/trigger.js";
import type * as calendarHttp from "../calendarHttp.js";
import type * as calendarSync from "../calendarSync.js";
import type * as connections from "../connections.js";
import type * as core_account from "../core/account.js";
import type * as core_activity from "../core/activity.js";
import type * as core_alerts from "../core/alerts.js";
import type * as core_calendar from "../core/calendar.js";
import type * as core_connections from "../core/connections.js";
import type * as core_habits from "../core/habits.js";
import type * as core_inbox from "../core/inbox.js";
import type * as core_library from "../core/library.js";
import type * as core_medical from "../core/medical.js";
import type * as core_money from "../core/money.js";
import type * as core_moneyLinks from "../core/moneyLinks.js";
import type * as core_music from "../core/music.js";
import type * as core_notes from "../core/notes.js";
import type * as core_nutrition from "../core/nutrition.js";
import type * as core_partners from "../core/partners.js";
import type * as core_photos from "../core/photos.js";
import type * as core_planner from "../core/planner.js";
import type * as core_profile from "../core/profile.js";
import type * as core_programs from "../core/programs.js";
import type * as core_progress from "../core/progress.js";
import type * as core_screen from "../core/screen.js";
import type * as core_spend from "../core/spend.js";
import type * as core_statements from "../core/statements.js";
import type * as core_tokens from "../core/tokens.js";
import type * as core_whoop from "../core/whoop.js";
import type * as core_workouts from "../core/workouts.js";
import type * as crons from "../crons.js";
import type * as data_templates from "../data/templates.js";
import type * as habits from "../habits.js";
import type * as habits_engine from "../habits/engine.js";
import type * as habits_model from "../habits/model.js";
import type * as http from "../http.js";
import type * as importer from "../importer.js";
import type * as inbox from "../inbox.js";
import type * as inbox_model from "../inbox/model.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_background from "../lib/background.js";
import type * as lib_brand from "../lib/brand.js";
import type * as lib_commands from "../lib/commands.js";
import type * as lib_crypto from "../lib/crypto.js";
import type * as lib_marks from "../lib/marks.js";
import type * as lib_oauth from "../lib/oauth.js";
import type * as lib_owned from "../lib/owned.js";
import type * as lib_rest from "../lib/rest.js";
import type * as lib_revoke from "../lib/revoke.js";
import type * as lib_scopes from "../lib/scopes.js";
import type * as lib_sentence from "../lib/sentence.js";
import type * as lib_time from "../lib/time.js";
import type * as lib_undo from "../lib/undo.js";
import type * as lib_util from "../lib/util.js";
import type * as lib_vault from "../lib/vault.js";
import type * as library from "../library.js";
import type * as medical from "../medical.js";
import type * as medical_model from "../medical/model.js";
import type * as money from "../money.js";
import type * as money_ai from "../money/ai.js";
import type * as money_amount from "../money/amount.js";
import type * as money_budget from "../money/budget.js";
import type * as money_categories from "../money/categories.js";
import type * as money_dates from "../money/dates.js";
import type * as money_errors from "../money/errors.js";
import type * as money_ingest from "../money/ingest.js";
import type * as money_linkAuth from "../money/linkAuth.js";
import type * as money_match from "../money/match.js";
import type * as money_mcpRead from "../money/mcpRead.js";
import type * as money_merchant from "../money/merchant.js";
import type * as money_model from "../money/model.js";
import type * as money_prepare from "../money/prepare.js";
import type * as money_seal from "../money/seal.js";
import type * as money_sms from "../money/sms.js";
import type * as money_spend from "../money/spend.js";
import type * as money_statement from "../money/statement.js";
import type * as money_store from "../money/store.js";
import type * as money_table from "../money/table.js";
import type * as moneyCapture from "../moneyCapture.js";
import type * as moneyHttp from "../moneyHttp.js";
import type * as moneyLinks from "../moneyLinks.js";
import type * as moneyStore from "../moneyStore.js";
import type * as music from "../music.js";
import type * as music_api from "../music/api.js";
import type * as music_model from "../music/model.js";
import type * as music_spotify from "../music/spotify.js";
import type * as music_youtube from "../music/youtube.js";
import type * as musicHttp from "../musicHttp.js";
import type * as musicStore from "../musicStore.js";
import type * as notes from "../notes.js";
import type * as notes_list from "../notes/list.js";
import type * as notes_model from "../notes/model.js";
import type * as notes_text from "../notes/text.js";
import type * as notesStore from "../notesStore.js";
import type * as nutrition from "../nutrition.js";
import type * as nutrition_model from "../nutrition/model.js";
import type * as oauth from "../oauth.js";
import type * as oauthHttp from "../oauthHttp.js";
import type * as pairing from "../pairing.js";
import type * as partners from "../partners.js";
import type * as partners_board from "../partners/board.js";
import type * as partners_gate from "../partners/gate.js";
import type * as partners_links from "../partners/links.js";
import type * as partners_model from "../partners/model.js";
import type * as partnersDisplay from "../partnersDisplay.js";
import type * as photos from "../photos.js";
import type * as photos_model from "../photos/model.js";
import type * as photosStore from "../photosStore.js";
import type * as planner from "../planner.js";
import type * as planner_colors from "../planner/colors.js";
import type * as planner_engine from "../planner/engine.js";
import type * as planner_model from "../planner/model.js";
import type * as plannerSeed from "../plannerSeed.js";
import type * as profile from "../profile.js";
import type * as programs from "../programs.js";
import type * as progress from "../progress.js";
import type * as reviewer from "../reviewer.js";
import type * as screen from "../screen.js";
import type * as screenView from "../screenView.js";
import type * as seed from "../seed.js";
import type * as signin from "../signin.js";
import type * as spotify from "../spotify.js";
import type * as tokens from "../tokens.js";
import type * as tools_annotations from "../tools/annotations.js";
import type * as tools_registry from "../tools/registry.js";
import type * as vault from "../vault.js";
import type * as whoop from "../whoop.js";
import type * as whoop_api from "../whoop/api.js";
import type * as whoop_model from "../whoop/model.js";
import type * as whoop_signature from "../whoop/signature.js";
import type * as whoopHttp from "../whoopHttp.js";
import type * as whoopStore from "../whoopStore.js";
import type * as whoopSync from "../whoopSync.js";
import type * as workouts from "../workouts.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  account: typeof account;
  "accounts/email": typeof accounts_email;
  "accounts/identity": typeof accounts_identity;
  activity: typeof activity;
  agent: typeof agent;
  auth: typeof auth;
  beta: typeof beta;
  calendar: typeof calendar;
  "calendar/google": typeof calendar_google;
  "calendar/model": typeof calendar_model;
  "calendar/render": typeof calendar_render;
  "calendar/trigger": typeof calendar_trigger;
  calendarHttp: typeof calendarHttp;
  calendarSync: typeof calendarSync;
  connections: typeof connections;
  "core/account": typeof core_account;
  "core/activity": typeof core_activity;
  "core/alerts": typeof core_alerts;
  "core/calendar": typeof core_calendar;
  "core/connections": typeof core_connections;
  "core/habits": typeof core_habits;
  "core/inbox": typeof core_inbox;
  "core/library": typeof core_library;
  "core/medical": typeof core_medical;
  "core/money": typeof core_money;
  "core/moneyLinks": typeof core_moneyLinks;
  "core/music": typeof core_music;
  "core/notes": typeof core_notes;
  "core/nutrition": typeof core_nutrition;
  "core/partners": typeof core_partners;
  "core/photos": typeof core_photos;
  "core/planner": typeof core_planner;
  "core/profile": typeof core_profile;
  "core/programs": typeof core_programs;
  "core/progress": typeof core_progress;
  "core/screen": typeof core_screen;
  "core/spend": typeof core_spend;
  "core/statements": typeof core_statements;
  "core/tokens": typeof core_tokens;
  "core/whoop": typeof core_whoop;
  "core/workouts": typeof core_workouts;
  crons: typeof crons;
  "data/templates": typeof data_templates;
  habits: typeof habits;
  "habits/engine": typeof habits_engine;
  "habits/model": typeof habits_model;
  http: typeof http;
  importer: typeof importer;
  inbox: typeof inbox;
  "inbox/model": typeof inbox_model;
  "lib/access": typeof lib_access;
  "lib/auth": typeof lib_auth;
  "lib/background": typeof lib_background;
  "lib/brand": typeof lib_brand;
  "lib/commands": typeof lib_commands;
  "lib/crypto": typeof lib_crypto;
  "lib/marks": typeof lib_marks;
  "lib/oauth": typeof lib_oauth;
  "lib/owned": typeof lib_owned;
  "lib/rest": typeof lib_rest;
  "lib/revoke": typeof lib_revoke;
  "lib/scopes": typeof lib_scopes;
  "lib/sentence": typeof lib_sentence;
  "lib/time": typeof lib_time;
  "lib/undo": typeof lib_undo;
  "lib/util": typeof lib_util;
  "lib/vault": typeof lib_vault;
  library: typeof library;
  medical: typeof medical;
  "medical/model": typeof medical_model;
  money: typeof money;
  "money/ai": typeof money_ai;
  "money/amount": typeof money_amount;
  "money/budget": typeof money_budget;
  "money/categories": typeof money_categories;
  "money/dates": typeof money_dates;
  "money/errors": typeof money_errors;
  "money/ingest": typeof money_ingest;
  "money/linkAuth": typeof money_linkAuth;
  "money/match": typeof money_match;
  "money/mcpRead": typeof money_mcpRead;
  "money/merchant": typeof money_merchant;
  "money/model": typeof money_model;
  "money/prepare": typeof money_prepare;
  "money/seal": typeof money_seal;
  "money/sms": typeof money_sms;
  "money/spend": typeof money_spend;
  "money/statement": typeof money_statement;
  "money/store": typeof money_store;
  "money/table": typeof money_table;
  moneyCapture: typeof moneyCapture;
  moneyHttp: typeof moneyHttp;
  moneyLinks: typeof moneyLinks;
  moneyStore: typeof moneyStore;
  music: typeof music;
  "music/api": typeof music_api;
  "music/model": typeof music_model;
  "music/spotify": typeof music_spotify;
  "music/youtube": typeof music_youtube;
  musicHttp: typeof musicHttp;
  musicStore: typeof musicStore;
  notes: typeof notes;
  "notes/list": typeof notes_list;
  "notes/model": typeof notes_model;
  "notes/text": typeof notes_text;
  notesStore: typeof notesStore;
  nutrition: typeof nutrition;
  "nutrition/model": typeof nutrition_model;
  oauth: typeof oauth;
  oauthHttp: typeof oauthHttp;
  pairing: typeof pairing;
  partners: typeof partners;
  "partners/board": typeof partners_board;
  "partners/gate": typeof partners_gate;
  "partners/links": typeof partners_links;
  "partners/model": typeof partners_model;
  partnersDisplay: typeof partnersDisplay;
  photos: typeof photos;
  "photos/model": typeof photos_model;
  photosStore: typeof photosStore;
  planner: typeof planner;
  "planner/colors": typeof planner_colors;
  "planner/engine": typeof planner_engine;
  "planner/model": typeof planner_model;
  plannerSeed: typeof plannerSeed;
  profile: typeof profile;
  programs: typeof programs;
  progress: typeof progress;
  reviewer: typeof reviewer;
  screen: typeof screen;
  screenView: typeof screenView;
  seed: typeof seed;
  signin: typeof signin;
  spotify: typeof spotify;
  tokens: typeof tokens;
  "tools/annotations": typeof tools_annotations;
  "tools/registry": typeof tools_registry;
  vault: typeof vault;
  whoop: typeof whoop;
  "whoop/api": typeof whoop_api;
  "whoop/model": typeof whoop_model;
  "whoop/signature": typeof whoop_signature;
  whoopHttp: typeof whoopHttp;
  whoopStore: typeof whoopStore;
  whoopSync: typeof whoopSync;
  workouts: typeof workouts;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};

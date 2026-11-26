/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agent from "../agent.js";
import type * as auth from "../auth.js";
import type * as core_library from "../core/library.js";
import type * as core_music from "../core/music.js";
import type * as core_profile from "../core/profile.js";
import type * as core_programs from "../core/programs.js";
import type * as core_progress from "../core/progress.js";
import type * as core_tasks from "../core/tasks.js";
import type * as core_tokens from "../core/tokens.js";
import type * as core_whoop from "../core/whoop.js";
import type * as core_workouts from "../core/workouts.js";
import type * as crons from "../crons.js";
import type * as data_templates from "../data/templates.js";
import type * as http from "../http.js";
import type * as importer from "../importer.js";
import type * as lib_commands from "../lib/commands.js";
import type * as lib_taskBoard from "../lib/taskBoard.js";
import type * as lib_time from "../lib/time.js";
import type * as lib_util from "../lib/util.js";
import type * as library from "../library.js";
import type * as music from "../music.js";
import type * as music_api from "../music/api.js";
import type * as music_model from "../music/model.js";
import type * as musicHttp from "../musicHttp.js";
import type * as musicStore from "../musicStore.js";
import type * as profile from "../profile.js";
import type * as programs from "../programs.js";
import type * as progress from "../progress.js";
import type * as seed from "../seed.js";
import type * as spotify from "../spotify.js";
import type * as tasks from "../tasks.js";
import type * as tokens from "../tokens.js";
import type * as tools_registry from "../tools/registry.js";
import type * as whoop from "../whoop.js";
import type * as whoop_api from "../whoop/api.js";
import type * as whoop_model from "../whoop/model.js";
import type * as whoop_signature from "../whoop/signature.js";
import type * as whoopHttp from "../whoopHttp.js";
import type * as whoopStore from "../whoopStore.js";
import type * as whoopSync from "../whoopSync.js";
import type * as workouts from "../workouts.js";
import type * as youtube from "../youtube.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agent: typeof agent;
  auth: typeof auth;
  "core/library": typeof core_library;
  "core/music": typeof core_music;
  "core/profile": typeof core_profile;
  "core/programs": typeof core_programs;
  "core/progress": typeof core_progress;
  "core/tasks": typeof core_tasks;
  "core/tokens": typeof core_tokens;
  "core/whoop": typeof core_whoop;
  "core/workouts": typeof core_workouts;
  crons: typeof crons;
  "data/templates": typeof data_templates;
  http: typeof http;
  importer: typeof importer;
  "lib/commands": typeof lib_commands;
  "lib/taskBoard": typeof lib_taskBoard;
  "lib/time": typeof lib_time;
  "lib/util": typeof lib_util;
  library: typeof library;
  music: typeof music;
  "music/api": typeof music_api;
  "music/model": typeof music_model;
  musicHttp: typeof musicHttp;
  musicStore: typeof musicStore;
  profile: typeof profile;
  programs: typeof programs;
  progress: typeof progress;
  seed: typeof seed;
  spotify: typeof spotify;
  tasks: typeof tasks;
  tokens: typeof tokens;
  "tools/registry": typeof tools_registry;
  whoop: typeof whoop;
  "whoop/api": typeof whoop_api;
  "whoop/model": typeof whoop_model;
  "whoop/signature": typeof whoop_signature;
  whoopHttp: typeof whoopHttp;
  whoopStore: typeof whoopStore;
  whoopSync: typeof whoopSync;
  workouts: typeof workouts;
  youtube: typeof youtube;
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

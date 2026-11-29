/**
 * The tool surface exposed to AI agents (MCP). Every entry is a command that
 * the app UI also uses, so agents can do anything a person can in the app.
 */
import type { AnyCommand } from "../lib/commands";
import * as library from "../core/library";
import * as music from "../core/music";
import * as profile from "../core/profile";
import * as programs from "../core/programs";
import * as progress from "../core/progress";
import * as tokens from "../core/tokens";
import * as workouts from "../core/workouts";
import * as planner from "../core/planner";
import * as calendar from "../core/calendar";
import * as whoop from "../core/whoop";
import * as screen from "../core/screen";

export const TOOLS: AnyCommand[] = [
  screen.getScreenLink,
  screen.createScreenLink,
  screen.revokeScreenLink,
  screen.controlScreenTool,
  screen.connectCalendar,

  profile.me,
  profile.updateProfile,

  library.searchExercises,
  library.recentExercises,
  library.getExercise,
  library.createExercise,

  programs.getActiveProgram,
  programs.getProgramDay,
  programs.getWeek,
  programs.listTemplates,
  programs.startProgram,
  programs.createEmptyProgram,
  programs.renameProgram,
  programs.updateDay,
  programs.arrangeWeek,
  programs.addSlot,
  programs.updateSlot,
  programs.removeSlot,
  programs.swapSlot,
  programs.moveSlot,
  programs.overrideDay,
  programs.clearOverride,

  workouts.getActiveWorkout,
  workouts.getWorkout,
  workouts.listWorkouts,
  workouts.startWorkout,
  workouts.addWorkoutExercise,
  workouts.removeWorkoutExercise,
  workouts.swapWorkoutExercise,
  workouts.updateWorkoutExercise,
  workouts.addSet,
  workouts.updateSet,
  workouts.completeSet,
  workouts.uncompleteSet,
  workouts.removeSet,
  workouts.setRest,
  workouts.finishWorkout,
  workouts.discardWorkout,
  workouts.updateWorkout,
  workouts.logWorkout,

  progress.muscleVolume,
  progress.trainingSummary,
  progress.recentPrs,
  progress.listBodyMetrics,
  progress.logBodyMetric,
  progress.deleteBodyMetric,
  progress.recentActivity,


  planner.getDay,
  planner.getWeek,
  planner.getRhythm,
  planner.addBlock,
  planner.updateBlock,
  planner.removeBlock,
  planner.shiftDay,
  planner.extendBlock,
  planner.setDayMode,
  planner.resetDay,
  planner.swapBlocks,
  planner.restoreDay,
  planner.checkIn,
  planner.closeout,
  planner.upsertRhythmBlock,
  planner.removeRhythmBlock,
  planner.applyRhythmToDay,
  planner.upsertArea,
  planner.setupPlanner,

  calendar.getCalendarSync,
  calendar.syncCalendar,
  calendar.disconnectCalendar,

  whoop.getWhoop,
  whoop.getWhoopForWorkout,
  whoop.syncWhoop,
  whoop.connectWhoop,
  whoop.disconnectWhoopTool,

  music.getMusicConnections,
  music.browseMusic,
  music.getSpotifyPlayback,
  music.listSpotifyDevices,
  music.getSpotifyQueue,
  music.controlSpotify,
  music.connectMusic,
  music.disconnectMusicTool,

  tokens.listTokens,
  tokens.revokeToken,
];

export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

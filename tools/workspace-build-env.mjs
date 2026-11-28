#!/usr/bin/env node
// Copyright (c) the project owner

/** Build child processes serially with a configurable V8 old-space ceiling. */
export function workspaceBuildEnvironment(env = process.env) {
  const raw = env.OI_BUILD_MAX_OLD_SPACE_MB;
  const maxOldSpaceMb = raw === undefined || raw.trim() === "" ? 4_096 : Number(raw);
  if (!Number.isSafeInteger(maxOldSpaceMb) || maxOldSpaceMb < 512 || maxOldSpaceMb > 8_192) {
    throw new RangeError("OI_BUILD_MAX_OLD_SPACE_MB must be an integer from 512 to 8192");
  }
  const nodeOptions = [env.NODE_OPTIONS?.trim(), `--max-old-space-size=${maxOldSpaceMb}`]
    .filter((value) => Boolean(value))
    .join(" ");
  return { ...env, NODE_OPTIONS: nodeOptions };
}

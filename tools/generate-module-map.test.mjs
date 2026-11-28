// Copyright (c) the project owner

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderModuleMap } from "./generate-module-map.mjs";

const checkedIn = readFileSync(new URL("../docs/architecture/MODULE-MAP.md", import.meta.url), "utf8");

test("the generated workspace module map matches current package manifests", () => {
  assert.equal(checkedIn, renderModuleMap());
});

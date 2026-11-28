#!/usr/bin/env node
// Copyright (c) the project owner
import {
  renderPersonalAssistantDemoV2EvalJson,
  renderPersonalAssistantDemoV2EvalMarkdown,
  runPersonalAssistantDemoV2Eval,
} from "../dist/index.js";

const report = await runPersonalAssistantDemoV2Eval();
const json = process.argv.includes("--json");
console.log(json ? renderPersonalAssistantDemoV2EvalJson(report) : renderPersonalAssistantDemoV2EvalMarkdown(report));
if (report.status !== "passed") process.exitCode = 1;

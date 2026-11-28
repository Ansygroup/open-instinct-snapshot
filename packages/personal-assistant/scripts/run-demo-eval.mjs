#!/usr/bin/env node
// Copyright (c) the project owner
import {
  renderPersonalAssistantDemoEvalJson,
  renderPersonalAssistantDemoEvalMarkdown,
  runPersonalAssistantDemoEval,
} from "../dist/index.js";

const report = await runPersonalAssistantDemoEval();
const json = process.argv.includes("--json");
console.log(json ? renderPersonalAssistantDemoEvalJson(report) : renderPersonalAssistantDemoEvalMarkdown(report));
if (report.status !== "passed") process.exitCode = 1;

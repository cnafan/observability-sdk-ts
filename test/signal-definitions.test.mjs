/*
 * Copyright (c) 2026 Huawei Technologies Co., Ltd.
 * All Rights Reserved.
 *
 * SPDX-License-Identifier: Apache-2.0
 *
 *    Licensed under the Apache License, Version 2.0 (the License); you may
 *    not use this file except in compliance with the License. You may obtain
 *    a copy of the License at
 *
 *         http://www.apache.org/licenses/LICENSE-2.0
 *
 *    Unless required by applicable law or agreed to in writing, software
 *    distributed under the License is distributed on an AS IS BASIS, WITHOUT
 *    WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the
 *    License for the specific language governing permissions and limitations
 *    under the License.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SignalNames } from "../dist/index.js";
import { loadCatalog, resolveSpanDefinition, shortName } from "../dist/definitions.js";
import { ValidationFailure } from "../dist/validation.js";

const CONFIG_DIR = new URL("../src/config/", import.meta.url);
// Git may check the YAML files out with LF or CRLF line endings. Hash the
// normalized content so the parity check is identical on every platform.
const JAVA_PARITY_HASHES = {
  "a2at.yaml": "8d9fe36e0f6aec86faf696692ac83daf4fc78853b7b67dedda4fe74b9718a530",
  "agent.yaml": "2ac9f19634423054a699bd7748ce5db0c52e84de120b9b739cca0d5b411edd92",
  "workflow.yaml": "817e8ea775bab847d9a85e101d9fa4cd9d89b63b0020bdfe0ad65ec4b2530e08",
};

test("bundled YAML matches the Java v1.0.0 zh resources after newline normalization", () => {
  for (const [name, expected] of Object.entries(JAVA_PARITY_HASHES)) {
    const text = readFileSync(new URL(name, CONFIG_DIR), "utf8").replace(/\r\n/g, "\n");
    assert.equal(createHash("sha256").update(text, "utf8").digest("hex"), expected, name);
  }
});

test("catalog loads all signals with version 1.0.0", () => {
  const catalog = loadCatalog();
  assert.deepEqual(Object.fromEntries(catalog.versions), { a2at: "1.0.0", agent: "1.0.0", workflow: "1.0.0" });
  assert.equal(catalog.attributes.size, 65);
  assert.equal(catalog.metrics.size, 17);
  assert.equal(catalog.a2a.traceNames.size, 16);
  assert.equal(catalog.spans.size, 4);
  assert.equal(catalog.logs.size, 4);
  assert.equal(catalog.messageLog, "message");
  assert.equal(catalog.a2a.message, "SendMessage");
  assert.equal(catalog.a2a.stream, "SendStreamingMessage");
  assert.equal(catalog.a2a.streamEvent, "SendStreamingMessage-event");
  assert.equal(catalog.a2a.streamError, "SendStreamingMessage-end");
  assert.equal(catalog.a2a.subscribeEvent, "SubscribeToTask-event");
  assert.equal(catalog.a2a.subscribeEnd, "SubscribeToTask-end");
  assert.ok(catalog.a2a.clientOnlyTraces.has("GetExtendedAgentCard"));
  assert.ok(catalog.a2a.clientOnlyTraces.has("SendPushNotification"));
  assert.equal(catalog.a2a.serverOnlyTraces.size, 0);
  assert.ok(catalog.namedTrace("workflow"));
  assert.ok(catalog.namedTrace("step.collect"));
  assert.equal(catalog.namedTrace("step."), undefined);
  assert.ok(catalog.namedLog("agent.lcm"));
  assert.ok(catalog.namedLog("substep"));
  assert.ok(catalog.namedLog("workflow"));
  assert.ok(catalog.namedLog("step"));
});

test("SignalNames matches the bundled definitions exactly", () => {
  const catalog = loadCatalog();
  assert.deepEqual(new Set(Object.values(SignalNames.Metric)), new Set(catalog.metrics.keys()));
  const traces = new Set(catalog.a2a.traceNames);
  for (const name of ["workflow", "step.", "substep."]) traces.add(name);
  assert.deepEqual(new Set(Object.values(SignalNames.Trace)), traces);
  const logs = new Set([catalog.messageLog, "agent.lcm", "step", "substep", "workflow"]);
  assert.deepEqual(new Set(Object.values(SignalNames.Log)), logs);
  assert.deepEqual(new Set(Object.values(SignalNames.Attribute)), new Set(catalog.attributes.keys()));
  assert.equal(Object.keys(SignalNames.Metric).length, 17);
  assert.equal(Object.keys(SignalNames.Attribute).length, 65);
  for (const group of [SignalNames, SignalNames.Trace, SignalNames.Metric, SignalNames.Log, SignalNames.Attribute]) {
    assert.equal(Object.isFrozen(group), true);
  }
  assert.equal(SignalNames.Trace.SEND_STREAMING_MESSAGE_END, "SendStreamingMessage-end");
  assert.equal(SignalNames.Metric.AUTHORIZATION_DURATION, "authorization.duration");
  assert.equal(SignalNames.Log.AGENT_LCM, "agent.lcm");
  assert.equal(SignalNames.Attribute.WORKFLOW_STEP_AUTOMATED, "workflow.step.automated");
});

test("v1.0.0 attributes and metrics carry the Java automation and authorization fields", () => {
  const catalog = loadCatalog();
  for (const key of ["workflow.automated", "workflow.step.automated", "substep.automated", "artifact.append", "artifact.last_chunk"]) {
    assert.equal(catalog.attributes.get(key)?.valueType, "boolean", key);
  }
  assert.equal(catalog.attributes.get("workflow.step.automated")?.signals, "SL");
  assert.equal(catalog.attributes.get("substep.automated")?.signals, "SL");
  assert.equal(catalog.attributes.get("workflow.automated")?.signals, "SML");
  assert.equal(catalog.attributes.get("gen_ai.system")?.signals, "M");
  assert.equal(catalog.attributes.get("gen_ai.token.modality")?.signals, "M");
  assert.equal(catalog.attributes.get("agent.skills")?.valueType, "string_array");
  assert.ok(catalog.attributes.get("workflow.status")?.values.size === 0);
  assert.equal(catalog.metrics.has("authorization.preauthorize.count"), false);
  assert.equal(catalog.metrics.has("authorization.execute.duration"), false);
  for (const name of ["authorization.count", "authorization.duration"]) {
    const metric = catalog.metrics.get(name);
    assert.ok(metric, name);
    assert.deepEqual([...metric.required], ["authorization.stage"]);
    assert.ok(metric.allowed.has("authorization.stage"));
  }
  for (const name of ["gen_ai.client.operation.duration", "gen_ai.agent.a2a.streaming.duration", "task.duration",
    "authorization.duration", "workflow.duration", "step.duration", "substep.duration"]) {
    assert.equal(catalog.metrics.get(name)?.unit, "s", name);
  }
  assert.equal(catalog.metrics.get("negotiation.rounds")?.unit, "{round}");
  assert.equal(catalog.metrics.get("negotiation.rounds")?.integer, true);
  assert.equal(catalog.metrics.get("gen_ai.client.operation.duration")?.a2a, true);
  assert.equal(catalog.metrics.get("task.count")?.histogram, false);
  assert.deepEqual([...catalog.metrics.get("task.duration").required], ["task.type"]);
  assert.deepEqual([...catalog.metrics.get("workflow.count").allowed], ["workflow.type", "workflow.status", "workflow.automated"]);
});

test("extensions expose terminal fields and the agent.lcm log", () => {
  const catalog = loadCatalog();
  for (const [extension, field] of [["task-t", "task.status"], ["notification-t", "notification.result"], ["authorization-t", "authorization.result"]]) {
    assert.ok(catalog.spans.get(extension)?.allowed.has(field), `${extension} span ${field}`);
    assert.ok(catalog.logs.get(extension)?.allowed.has(field), `${extension} log ${field}`);
  }
  assert.equal(catalog.spans.get("task-t")?.allowed.has("notification.result"), false);
  assert.equal(catalog.spans.get("authorization-t")?.allowed.has("task.status"), false);
  assert.ok(catalog.logs.get("authorization-t")?.allowed.has("authorization.stage"));
  assert.deepEqual([...catalog.logs.get("task-t").required], ["extension.name", "task.type"]);
  assert.ok(catalog.namedLog("agent.lcm"));
  assert.ok(catalog.namedLog("agent.lcm").allowed.has("agent.state"));
  assert.ok(catalog.namedLog("agent.lcm").allowed.has("agent.skills"));
});

test("span definitions follow Java extension selection rules", () => {
  const catalog = loadCatalog();
  const task = catalog.spans.get("task-t");
  const noExtension = resolveSpanDefinition(catalog, "SendStreamingMessage-event", undefined);
  assert.ok(noExtension.allowed.has("streaming-event"));
  assert.ok(noExtension.allowed.has("task.status.state"));
  const end = resolveSpanDefinition(catalog, "SendStreamingMessage-end", undefined);
  assert.equal(end.allowed.has("streaming-event"), false);
  assert.ok(end.allowed.has("request"));
  const subscribeEvent = resolveSpanDefinition(catalog, "SubscribeToTask-event", undefined);
  assert.ok(subscribeEvent.allowed.has("streaming-event"));
  const subscribeEnd = resolveSpanDefinition(catalog, "SubscribeToTask-end", undefined);
  assert.equal(subscribeEnd.allowed.has("streaming-event"), false);

  for (const name of ["SendMessage", "SendStreamingMessage"]) {
    const merged = resolveSpanDefinition(catalog, name, task);
    assert.equal(merged.extension, "task-t");
    assert.ok(merged.allowed.has("task.type"));
    assert.ok(merged.allowed.has("task.status"));
    assert.ok(merged.allowed.has("operation.name"));
    assert.deepEqual([...merged.required], [...task.required]);
  }
  for (const name of ["SendStreamingMessage-event", "SendStreamingMessage-end", "SendPushNotification"]) {
    const restricted = resolveSpanDefinition(catalog, name, task);
    assert.equal(restricted.extension, "task-t");
    assert.equal(restricted.allowed.has("task.type"), false, name);
    assert.ok(restricted.allowed.has("extension.name"), name);
    assert.deepEqual([...restricted.required], ["extension.name"]);
  }
  const eventWithExtension = resolveSpanDefinition(catalog, "SendStreamingMessage-event", task);
  assert.ok(eventWithExtension.allowed.has("streaming-event"));
  const endWithExtension = resolveSpanDefinition(catalog, "SendStreamingMessage-end", task);
  assert.equal(endWithExtension.allowed.has("streaming-event"), false);

  for (const name of ["SubscribeToTask", "SubscribeToTask-event", "SubscribeToTask-end", "GetTask"]) {
    assert.throws(() => resolveSpanDefinition(catalog, name, task), (error) => {
      assert.ok(error instanceof ValidationFailure);
      assert.equal(error.reason, "INVALID_EXTENSION");
      return true;
    }, name);
  }
});

test("shortName strips the a2a and a2at prefixes", () => {
  assert.equal(shortName("gen_ai.agent.a2a.task_id"), "task_id");
  assert.equal(shortName("gen_ai.agent.a2at.task_id"), "task_id");
  assert.equal(shortName("task_id"), "task_id");
  assert.equal(shortName("gen_ai.agent.a2at.operation.name"), "operation.name");
});

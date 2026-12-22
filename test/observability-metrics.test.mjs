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
import test from "node:test";
import { DataPointType } from "@opentelemetry/sdk-metrics";
import { loadCatalog } from "../dist/definitions.js";
import { captureWarnings, createHarness, ensureContextManager } from "./helpers.mjs";

function dimensionValue(dimension) {
  switch (dimension) {
    case "operation.name": return "SendMessage";
    case "gen_ai.system": return "a2a";
    case "negotiation.result": return "accept";
    case "workflow.status": return "completed";
    case "workflow.step.status": return "done";
    case "workflow.automated": return true;
    case "gen_ai.token.modality": return "text";
    case "gen_ai.provider.name": return "openai";
    case "gen_ai.operation.name": return "chat";
    default: return "test";
  }
}

test("every configured metric exports its Java type, unit, and dimensions", async (t) => {
  const h = createHarness();
  t.after(() => h.close());
  const catalog = loadCatalog();
  for (const [name, definition] of catalog.metrics) {
    const attributes = {};
    for (const dimension of definition.allowed) attributes[dimension] = dimensionValue(dimension);
    h.observe.metric(name, 2, attributes);
  }
  const metrics = await h.metrics();
  assert.equal(metrics.length, catalog.metrics.size);
  assert.equal(metrics.length, 17);
  for (const [name, definition] of catalog.metrics) {
    const metric = metrics.find((item) => item.descriptor.name === definition.name);
    assert.ok(metric, name);
    assert.equal(metric.descriptor.unit, definition.unit, name);
    const point = metric.dataPoints[0];
    assert.ok(point, name);
    if (definition.histogram) {
      assert.equal(metric.dataPointType, DataPointType.HISTOGRAM, name);
      assert.equal(point.value.count, 1, name);
      assert.equal(point.value.sum, 2, name);
    } else {
      assert.equal(metric.dataPointType, DataPointType.SUM, name);
      assert.equal(metric.isMonotonic, true, name);
      assert.equal(point.value, 2, name);
    }
    assert.equal(Object.keys(point.attributes).length, definition.allowed.size, name);
    for (const dimension of definition.allowed) {
      const declaredName = catalog.attributes.get(dimension).name;
      assert.deepEqual(point.attributes[declaredName], dimensionValue(dimension), `${name}.${dimension}`);
    }
    if (definition.a2a) assert.equal(point.attributes["gen_ai.system"], "a2a", name);
  }
});

test("A2A metrics require operation.name, write gen_ai.system, and reject a2at-prefixed names", async (t) => {
  const h = createHarness();
  t.after(() => h.close());
  const o = h.observe;
  o.metric("gen_ai.client.operation.duration", 0.125, { "operation.name": "SendMessage" });
  o.metric("gen_ai.agent.a2a.streaming.duration", 0.5, {
    "gen_ai.agent.a2a.operation.name": "SendStreamingMessage",
    "error.type": "timeout",
    "gen_ai.system": "a2a",
  });
  o.metric("gen_ai.client.operation.duration", 100, {});
  o.metric("gen_ai.client.operation.duration", 100, { "operation.name": "SendMessage", "gen_ai.system": "wrong" });
  o.metric("gen_ai.client.operation.duration", 100, { "operation.name": "SendMessage", "task_id": "wrong" });
  o.metric("gen_ai.agent.a2at.gen_ai.client.operation.duration", 100, { "operation.name": "SendMessage" });
  o.metric("gen_ai.agent.a2at.gen_ai.agent.a2a.streaming.duration", 100, { "operation.name": "SendMessage" });
  o.metric("gen_ai.client.operation.duration", 100, { "operation.name": "   " });
  o.metric("gen_ai.client.operation.duration", Number.NaN, { "operation.name": "SendMessage" });
  o.metric("gen_ai.client.operation.duration", Number.POSITIVE_INFINITY, { "operation.name": "SendMessage" });
  o.metric("gen_ai.client.operation.duration", -1, { "operation.name": "SendMessage" });
  o.metric("gen_ai.client.operation.duration", 1, { "operation.name": 7 });
  o.metric("unknown.metric", 1, {});

  const metrics = await h.metrics();
  assert.equal(metrics.length, 2);
  const operation = metrics.find((item) => item.descriptor.name === "gen_ai.client.operation.duration");
  assert.equal(operation.descriptor.unit, "s");
  assert.equal(operation.dataPoints.length, 1);
  assert.equal(operation.dataPoints[0].value.count, 1);
  assert.equal(operation.dataPoints[0].value.sum, 0.125);
  assert.deepEqual(operation.dataPoints[0].attributes, {
    "gen_ai.agent.a2a.operation.name": "SendMessage",
    "gen_ai.system": "a2a",
  });
  const streaming = metrics.find((item) => item.descriptor.name === "gen_ai.agent.a2a.streaming.duration");
  assert.equal(streaming.dataPoints[0].value.sum, 0.5);
  assert.deepEqual(streaming.dataPoints[0].attributes, {
    "gen_ai.agent.a2a.operation.name": "SendStreamingMessage",
    "gen_ai.system": "a2a",
    "error.type": "timeout",
  });
});

test("non-A2A metrics enforce required dimensions and reject wrong types and values", async (t) => {
  const h = createHarness();
  t.after(() => h.close());
  const warnings = captureWarnings();
  t.after(() => warnings.restore());
  const o = h.observe;

  o.metric("task.duration", 1, { "task.object": "x" });
  o.metric("task.duration", 1, { "task.type": "   " });
  o.metric("task.duration", 1, { "task.type": "diagnosis", "notification.topic": "wrong-extension" });
  o.metric("task.count", -1, { "task.type": "diagnosis" });
  o.metric("task.count", 1.5, { "task.type": "diagnosis" });
  o.metric("task.count", Number.NaN, { "task.type": "diagnosis" });
  o.metric("task.count", Number.POSITIVE_INFINITY, { "task.type": "diagnosis" });
  o.metric("task.count", Number.MAX_SAFE_INTEGER + 1, { "task.type": "diagnosis" });
  o.metric("negotiation.rounds", 1.5, {});
  o.metric("authorization.count", 1, { "authorization.result": "allowed" });
  o.metric("authorization.duration", 1, { "authorization.policy.operation.type": "create" });
  o.metric("authorization.preauthorize.count", 1, { "authorization.stage": "preauthorize" });
  o.metric("authorization.execute.count", 1, { "authorization.stage": "execute" });
  o.metric("step.count", 1, { "workflow.step.status": "success" });
  o.metric("substep.count", 1, { "substep.status": "success", "gen_ai.agent.name": "agent", "substep.automated": false });
  o.metric("workflow.count", 1, { "workflow.type": "diagnosis", "workflow.status": "completed", "workflow.automated": "true" });
  o.metric("gen_ai.client.inference.usage.input_tokens", 1, { "gen_ai.operation.name": "chat", "gen_ai.provider.name": "openai" });
  o.metric("gen_ai.client.inference.usage.input_tokens", 1, {
    "gen_ai.operation.name": "chat", "gen_ai.provider.name": "openai", "gen_ai.token.modality": "text", "workflow.type": "wrong",
  });
  o.metric("task.duration", 1, { "task.type": "diagnosis", "gen_ai.agent.a2at.task.type": "diagnosis" });
  assert.equal((await h.metrics()).length, 0);
  assert.ok(warnings.messages.length >= 19);
  for (const message of warnings.messages) assert.match(message, /^Observation metric rejected reason=/);
  assert.match(warnings.messages.join("\n"), /reason=MISSING_REQUIRED_ATTRIBUTE/);
  assert.match(warnings.messages.join("\n"), /reason=INVALID_ARGUMENT/);
  assert.match(warnings.messages.join("\n"), /reason=INVALID_ATTRIBUTE/);
  assert.match(warnings.messages.join("\n"), /reason=INVALID_TYPE/);
  assert.match(warnings.messages.join("\n"), /reason=UNKNOWN_SIGNAL/);
});

test("valid non-A2A metrics, automation flags, and authorization stage export correctly", async (t) => {
  const h = createHarness();
  t.after(() => h.close());
  const o = h.observe;
  o.metric("task.duration", 0.042, { "task.type": "diagnosis", "task.object": "incident" });
  o.metric("task.count", 1, { "task.type": "diagnosis", "task.status": "completed" });
  o.metric("negotiation.rounds", 3, { "negotiation.id": "n1", "negotiation.result": "accept" });
  o.metric("negotiation.count", 2, { "negotiation.result": "accept" });
  o.metric("notification.count", 2, { "notification.topic": "t", "notification.result": "sent" });
  o.metric("authorization.count", 2, {
    "authorization.stage": "preauthorize",
    "authorization.policy.operation.type": "create",
    "authorization.result": "allowed",
  });
  o.metric("authorization.duration", 2, { "authorization.stage": "execute", "authorization.result": "denied" });
  o.metric("workflow.count", 1, { "workflow.type": "diagnosis", "workflow.status": "completed", "workflow.automated": true });
  o.metric("workflow.duration", 42, { "workflow.type": "diagnosis", "workflow.status": "completed" });
  o.metric("step.count", 1, { "workflow.step.status": "success", "gen_ai.agent.name": "agent" });
  o.metric("step.duration", 5, { "workflow.step.status": "success", "gen_ai.agent.name": "agent" });
  o.metric("substep.count", 1, { "substep.status": "success", "gen_ai.agent.name": "agent" });
  o.metric("substep.duration", 8, { "substep.status": "success", "gen_ai.agent.name": "agent" });
  o.metric("gen_ai.client.inference.usage.input_tokens", 10, {
    "gen_ai.operation.name": "chat", "gen_ai.provider.name": "openai", "gen_ai.token.modality": "text",
  });
  o.metric("gen_ai.client.inference.usage.output_tokens", 30, {
    "gen_ai.operation.name": "chat", "gen_ai.provider.name": "openai", "gen_ai.token.modality": "text",
    "gen_ai.agent.name": "diagnosis-agent", "gen_ai.request.model": "model-1",
  });

  const metrics = await h.metrics();
  assert.equal(metrics.length, 15);
  const byName = new Map(metrics.map((metric) => [metric.descriptor.name, metric]));
  assert.equal(byName.get("gen_ai.agent.a2at.task.duration").dataPoints[0].value.sum, 0.042);
  assert.equal(byName.get("gen_ai.agent.a2at.task.duration").descriptor.unit, "s");
  assert.equal(byName.get("gen_ai.agent.a2at.negotiation.rounds").descriptor.unit, "{round}");
  assert.equal(byName.get("gen_ai.agent.a2at.negotiation.rounds").dataPoints[0].value.sum, 3);
  assert.equal(byName.get("gen_ai.agent.a2at.authorization.count").dataPoints[0].value, 2);
  assert.equal(byName.get("gen_ai.agent.a2at.authorization.duration").descriptor.unit, "s");
  const workflowCount = byName.get("gen_ai.agent.a2at.workflow.count");
  assert.equal(workflowCount.dataPoints[0].attributes["gen_ai.agent.a2at.workflow.automated"], true);
  const token = byName.get("gen_ai.client.inference.usage.output_tokens");
  assert.equal(token.dataPoints[0].value, 30);
  assert.equal(token.dataPoints[0].attributes["gen_ai.request.model"], "model-1");
});

test("metric aliases aggregate and the fourth argument accepts span or options", async (t) => {
  ensureContextManager();
  const h = createHarness();
  t.after(() => h.close());
  const warnings = captureWarnings();
  t.after(() => warnings.restore());
  const o = h.observe;
  const span = o.trace("SendMessage", "CLIENT", { "extension.name": "task-t", "task.type": "diagnosis" });
  o.metric("gen_ai.agent.a2at.task.duration", 2.5, { "gen_ai.agent.a2at.task.type": "diagnosis" });
  o.metric("task.duration", 3.5, { "task.type": "diagnosis" });
  o.metric("task.duration", 0.25, { "task.type": "diagnosis" }, span);
  o.metric("task.duration", 0.5, { "task.type": "diagnosis" }, { span });
  o.metric("task.duration", 0.75, { "task.type": "diagnosis" }, { context: span.context });
  o.metric("task.duration", 9, { "task.type": "diagnosis" }, { span: "not-a-span" });
  o.metric("task.duration", 9, { "task.type": "diagnosis" }, 42);
  span.end();
  const metrics = await h.metrics();
  assert.equal(metrics.length, 1);
  const point = metrics[0].dataPoints[0];
  assert.equal(point.value.count, 5);
  assert.equal(point.value.sum, 7.5);
  assert.equal(warnings.messages.length, 2);
});

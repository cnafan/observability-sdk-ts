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

import test from "node:test";
import assert from "node:assert/strict";
import { Role, TaskState } from "@a2a-js/sdk";
import { ServerCallContext } from "@a2a-js/sdk/server";
import {
  A2A_OPERATIONS,
  A2A_SPAN_ATTRIBUTES,
  A2A_STREAM_EVENT_ATTRIBUTES,
  eventAttributes,
  isStreamingOperation,
  isSupportedOperation,
  normalizeTraceHeaders,
  providerAttributes,
  providerEventAttributes,
  requestAttributes,
  supportsSide,
} from "../dist/mapping.js";
import { OpenanA2APlugin } from "../dist/index.js";
import { captureWarnings, createHarness } from "./helpers.mjs";
import { agentCard, artifactEvent, message, messageEvent, pushConfig, sendRequest, statusEvent, taskSnapshotEvent } from "./fixtures.mjs";

const ALL_METHODS = [
  "SendMessage",
  "SendStreamingMessage",
  "GetTask",
  "ListTasks",
  "CancelTask",
  "CreateTaskPushNotificationConfig",
  "GetTaskPushNotificationConfig",
  "ListTaskPushNotificationConfigs",
  "DeleteTaskPushNotificationConfig",
  "GetExtendedAgentCard",
  "SubscribeToTask",
];

test("all eleven official method names are supported; unknown names are not", () => {
  assert.deepEqual([...A2A_OPERATIONS].sort(), [...ALL_METHODS].sort());
  for (const method of ALL_METHODS) {
    assert.equal(isSupportedOperation(method), true, method);
    assert.equal(supportsSide(method, "client"), true, method);
    assert.equal(supportsSide(method, "server"), method !== "GetExtendedAgentCard", method);
  }
  for (const method of ["SendPushNotification", "sendMessage", "UnknownMethod", ""]) {
    assert.equal(isSupportedOperation(method), false, method);
  }
  assert.deepEqual(ALL_METHODS.filter(isStreamingOperation).sort(), ["SendStreamingMessage", "SubscribeToTask"]);
});

test("request attributes cover every operation without reading message bodies", () => {
  const messageAttributes = {
    "task_id": "t1",
    "context_id": "c1",
    "message_id": "m1",
    "role": "user",
    "parts.number": 2,
    "extensions": "https://example.test/ext/task-t",
  };
  assert.deepEqual(requestAttributes("SendMessage", sendRequest()), messageAttributes);
  assert.deepEqual(requestAttributes("SendStreamingMessage", sendRequest()), messageAttributes);
  assert.deepEqual(requestAttributes("GetTask", { id: "t1", tenant: "" }), { task_id: "t1" });
  assert.deepEqual(requestAttributes("CancelTask", { id: "t1", tenant: "", metadata: {} }), { task_id: "t1" });
  assert.deepEqual(requestAttributes("SubscribeToTask", { id: "t1", tenant: "" }), { task_id: "t1" });
  assert.deepEqual(requestAttributes("ListTasks", { tenant: "", contextId: "c9" }), { context_id: "c9" });
  assert.deepEqual(requestAttributes("CreateTaskPushNotificationConfig", pushConfig()), {
    task_id: "t1",
    config_id: "cfg1",
  });
  assert.deepEqual(requestAttributes("GetTaskPushNotificationConfig", { taskId: "t1", id: "cfg1", tenant: "" }), {
    task_id: "t1",
    config_id: "cfg1",
  });
  assert.deepEqual(requestAttributes("DeleteTaskPushNotificationConfig", { taskId: "t1", id: "cfg1", tenant: "" }), {
    task_id: "t1",
    config_id: "cfg1",
  });
  assert.deepEqual(requestAttributes("ListTaskPushNotificationConfigs", { taskId: "t1", tenant: "" }), {
    task_id: "t1",
  });
  assert.deepEqual(requestAttributes("GetExtendedAgentCard", { tenant: "" }), {});
  assert.deepEqual(requestAttributes("UnknownMethod", { id: "t1" }), {});
  assert.deepEqual(requestAttributes("GetTask", undefined), {});
  assert.deepEqual(requestAttributes("GetTask", "not a request"), {});

  const empty = requestAttributes("SendMessage", sendRequest({ message: message({ taskId: "", contextId: "", messageId: "", parts: [], extensions: [] }) }));
  assert.deepEqual(empty, { role: "user", "parts.number": 0 });

  const agent = requestAttributes("SendMessage", sendRequest({ message: message({ role: Role.ROLE_AGENT, parts: [message().parts[0]] }) }));
  assert.equal(agent.role, "agent");
  assert.equal(agent["parts.number"], 1);
  assert.equal(agent.extensions, "https://example.test/ext/task-t");

  const withoutMessage = requestAttributes("SendMessage", { tenant: "", message: undefined });
  assert.deepEqual(withoutMessage, {});
  const serialized = JSON.stringify(requestAttributes("SendMessage", sendRequest()));
  assert.ok(!serialized.includes("confidential prompt body"));
  assert.ok(!serialized.includes("bearer"));
});

test("stream event attributes map status, artifact, message and task snapshots", () => {
  const status = eventAttributes("SendStreamingMessage", statusEvent(TaskState.TASK_STATE_WORKING));
  assert.deepEqual(status, {
    "operation.name": "SendStreamingMessage",
    "streaming-event": "TaskStatusUpdateEvent",
    "task_id": "t1",
    "context_id": "c1",
    "task.status.state": "working",
  });
  assert.equal(
    eventAttributes("SendStreamingMessage", statusEvent(TaskState.TASK_STATE_INPUT_REQUIRED))["task.status.state"],
    "input_required",
  );
  assert.equal(
    eventAttributes("SendStreamingMessage", statusEvent(TaskState.TASK_STATE_AUTH_REQUIRED))["task.status.state"],
    "auth_required",
  );
  assert.equal(
    eventAttributes("SendStreamingMessage", statusEvent(TaskState.TASK_STATE_CANCELED))["task.status.state"],
    "canceled",
  );
  assert.equal(
    eventAttributes("SendStreamingMessage", statusEvent(TaskState.TASK_STATE_UNSPECIFIED))["task.status.state"],
    undefined,
  );

  const artifact = eventAttributes("SendStreamingMessage", artifactEvent());
  assert.deepEqual(artifact, {
    "operation.name": "SendStreamingMessage",
    "streaming-event": "TaskArtifactUpdateEvent",
    "task_id": "t1",
    "context_id": "c1",
    "artifact.name": "report",
    "parts.number": 2,
    "artifact.append": true,
    "artifact.last_chunk": false,
  });
  const noArtifact = eventAttributes(
    "SendStreamingMessage",
    artifactEvent({ artifact: undefined, append: undefined, lastChunk: undefined }),
  );
  assert.deepEqual(noArtifact, {
    "operation.name": "SendStreamingMessage",
    "streaming-event": "TaskArtifactUpdateEvent",
    "task_id": "t1",
    "context_id": "c1",
  });
  assert.ok(!JSON.stringify(artifact).includes("chunk one"));

  const messageAttrs = eventAttributes("SendStreamingMessage", messageEvent());
  assert.deepEqual(messageAttrs, {
    "operation.name": "SendStreamingMessage",
    "streaming-event": "Message",
    "task_id": "t1",
    "context_id": "c1",
    "message_id": "m-agent",
    "role": "agent",
    "parts.number": 2,
  });
  assert.ok(!JSON.stringify(messageAttrs).includes("confidential prompt body"));

  const snapshot = eventAttributes("SubscribeToTask", taskSnapshotEvent());
  assert.equal(snapshot["streaming-event"], "Task");
  assert.equal(snapshot["task_id"], "t1");
  assert.equal(snapshot["context_id"], "c1");
  assert.equal(snapshot["task.status.state"], "working");

  const messageUpdate = eventAttributes("SendStreamingMessage", {
    payload: {
      $case: "messageUpdate",
      value: { taskId: "t1", contextId: "c1", message: message({ messageId: "m2", role: Role.ROLE_USER }) },
    },
  });
  assert.equal(messageUpdate["streaming-event"], "TaskMessageUpdateEvent");
  assert.equal(messageUpdate["message_id"], "m2");
  assert.equal(messageUpdate["role"], "user");

  const streamError = eventAttributes("SendStreamingMessage", {
    payload: { $case: "error", value: { taskId: "t1", code: "INVALID_ARGUMENT", message: "secret detail" } },
  });
  assert.deepEqual(streamError, {
    "operation.name": "SendStreamingMessage",
    "streaming-event": "StreamError",
    "task_id": "t1",
  });
});

test("event mapping ignores unknown payload kinds and malformed events", () => {
  for (const event of [
    undefined,
    "text",
    {},
    { payload: { $case: "futureKind", value: { taskId: "t1" } } },
    { payload: { $case: "statusUpdate", value: "broken" } },
  ]) {
    const attributes = eventAttributes("SendStreamingMessage", event);
    assert.deepEqual(attributes, { "operation.name": "SendStreamingMessage" });
  }
  for (const attributes of [
    eventAttributes("SendStreamingMessage", statusEvent(TaskState.TASK_STATE_WORKING)),
    eventAttributes("SendStreamingMessage", artifactEvent()),
    eventAttributes("SendStreamingMessage", messageEvent()),
    eventAttributes("SubscribeToTask", taskSnapshotEvent()),
  ]) {
    for (const key of Object.keys(attributes)) {
      assert.equal(A2A_STREAM_EVENT_ATTRIBUTES.has(key), true, key);
    }
  }
  assert.equal(A2A_SPAN_ATTRIBUTES.has("streaming-event"), false);
  assert.equal(A2A_STREAM_EVENT_ATTRIBUTES.has("streaming-event"), true);
  assert.equal(A2A_SPAN_ATTRIBUTES.has("task.status.state"), false);
  assert.equal(A2A_SPAN_ATTRIBUTES.has("gen_ai.system"), false);
  assert.equal(A2A_SPAN_ATTRIBUTES.has("gen_ai.agent.name"), false);
  assert.equal(A2A_SPAN_ATTRIBUTES.has("gen_ai.response.model"), false);
  assert.equal(A2A_SPAN_ATTRIBUTES.has("extension.name"), false);
});

test("provider attributes are validated against the core catalog and extension definitions", () => {
  assert.equal(providerAttributes("GetTask", undefined), undefined);
  assert.equal(providerAttributes("GetTask", null), undefined);
  assert.equal(providerAttributes("GetTask", []), undefined);
  assert.equal(providerAttributes("GetTask", "text"), undefined);
  assert.deepEqual(providerAttributes("GetTask", { transport: "jsonrpc", "parts.number": 1, ignored: undefined }), {
    transport: "jsonrpc",
    "parts.number": 1,
  });
  for (const invalid of [
    { "unknown.attribute": "x" },
    { "task.type": "diagnosis" }, // extension attribute without extension.name
    { "extension.name": "task-t", "task.type": "diagnosis" }, // extension not allowed on GetTask
    { "extension.name": "task-t", "task.type": "diagnosis", "task.secret": "x" },
    { "extension.name": "task-t", "task.type": "diagnosis", "negotiation.id": "n1" }, // wrong extension field
  ]) {
    assert.equal(providerAttributes("GetTask", invalid), undefined, JSON.stringify(invalid));
  }

  const taskT = { "extension.name": "task-t", "task.type": "diagnosis", "task.object": "patient-1", "task.status": "completed" };
  assert.deepEqual(providerAttributes("SendMessage", taskT), taskT);
  assert.deepEqual(providerAttributes("SendStreamingMessage", taskT), taskT);
  assert.equal(providerAttributes("SendMessage", { "extension.name": "task-t" }), undefined);
  assert.deepEqual(providerAttributes("SendMessage", { "extension.name": "task-t", "task.type": "   " }), {
    "extension.name": "task-t",
    "task.type": "   ",
  });
  assert.deepEqual(providerAttributes("SendMessage", { "extension.name": "TASK-T", "task.type": "diagnosis" }), {
    "extension.name": "TASK-T",
    "task.type": "diagnosis",
  });
  assert.equal(providerAttributes("SendMessage", { "extension.name": "unknown-t", "task.type": "x" }), undefined);
  assert.equal(providerAttributes("SendMessage", { "extension.name": 7, "task.type": "x" }), undefined);

  const negotiation = { "extension.name": "negotiation-t", "negotiation.id": "n1", "negotiation.round": 2 };
  assert.deepEqual(providerAttributes("SendMessage", negotiation), negotiation);
  assert.deepEqual(
    providerAttributes("SendMessage", { "extension.name": "notification-t", "notification.topic": "task" }),
    { "extension.name": "notification-t", "notification.topic": "task" },
  );
  assert.deepEqual(
    providerAttributes("SendMessage", { "extension.name": "authorization-t", "authorization.stage": "execute" }),
    { "extension.name": "authorization-t", "authorization.stage": "execute" },
  );
  assert.equal(
    providerAttributes("SendMessage", { "extension.name": "notification-t", "notification.topic": "task", "task.type": "x" }),
    undefined,
  );

  const provided = providerAttributes("SendStreamingMessage", { ...taskT, "protocol.version": "1.0" });
  assert.deepEqual(providerEventAttributes("SendStreamingMessage", provided), {
    "extension.name": "task-t",
    "protocol.version": "1.0",
  });
  assert.deepEqual(providerEventAttributes("SubscribeToTask", provided), { "protocol.version": "1.0" });
  assert.deepEqual(providerEventAttributes("GetTask", { transport: "jsonrpc", "streaming-event": "Message" }), {
    transport: "jsonrpc",
    "streaming-event": "Message",
  });
  assert.deepEqual(providerEventAttributes("GetTask", { transport: "jsonrpc", "task.secret": "dropped" }), {
    transport: "jsonrpc",
  });
});

test("server trace headers are normalised case-insensitively and other headers are ignored", () => {
  assert.deepEqual(
    normalizeTraceHeaders({
      Traceparent: "00-abc-def-01",
      tracestate: "vendor=value",
      Authorization: "Bearer secret",
      cookie: "sid=secret",
      "x-request-id": "r1",
    }),
    { traceparent: "00-abc-def-01", tracestate: "vendor=value" },
  );
  assert.deepEqual(normalizeTraceHeaders({ TRACEPARENT: ["00-abc-def-01"] }), { traceparent: "00-abc-def-01" });
  assert.deepEqual(normalizeTraceHeaders({ traceparent: [1, "00-abc-def-01"] }), { traceparent: "00-abc-def-01" });
  assert.deepEqual(normalizeTraceHeaders({ traceparent: 42, tracestate: null }), {});
  assert.deepEqual(normalizeTraceHeaders(undefined), {});
  assert.deepEqual(normalizeTraceHeaders("not headers"), {});
});

test("unknown methods and client-only server methods pass through without spans or state", async (t) => {
  const h = createHarness();
  t.after(() => h.close());
  const plugin = new OpenanA2APlugin(h.observe);
  const card = agentCard();
  const options = { serviceParameters: { "x-custom": "kept" } };
  const serviceParameters = options.serviceParameters;
  const clientRequest = { method: "FutureMethod", payload: { id: "t1" }, agentCard: card, options };
  assert.equal(plugin.beforeClientRequest(clientRequest), undefined);
  assert.equal(options.serviceParameters, serviceParameters);
  assert.deepEqual(options.serviceParameters, { "x-custom": "kept" });
  assert.equal(plugin.aroundClientRequest(clientRequest, () => "passed-through"), "passed-through");
  assert.equal(
    plugin.afterClientRequest({ method: "FutureMethod", options, isStreamEvent: false, isFinal: true }),
    undefined,
  );

  const serverRequest = {
    method: "FutureMethod",
    payload: { id: "t1" },
    context: new ServerCallContext(),
    agentCard: card,
  };
  assert.equal(plugin.beforeHandlerRun(serverRequest), undefined);
  assert.equal(plugin.aroundHandlerRun(serverRequest, () => "passed-through"), "passed-through");
  assert.equal(
    plugin.afterHandlerRun({ method: "FutureMethod", context: serverRequest.context, isStreamEvent: true, payload: {} }),
    undefined,
  );

  const extendedCard = {
    method: "GetExtendedAgentCard",
    payload: { tenant: "" },
    context: new ServerCallContext(),
    agentCard: card,
  };
  plugin.beforeHandlerRun(extendedCard);
  assert.equal(plugin.aroundHandlerRun(extendedCard, () => "passed-through"), "passed-through");
  plugin.afterHandlerRun({ method: "GetExtendedAgentCard", context: extendedCard.context, isStreamEvent: false, isFinal: true });
  assert.equal(h.spans().length, 0);
});

test("a disabled SDK leaves client requests untouched and produces no records", async (t) => {
  const h = createHarness({ enabled: false });
  t.after(() => h.close());
  const warnings = captureWarnings();
  t.after(() => warnings.restore());
  const plugin = new OpenanA2APlugin(h.observe);
  const options = { serviceParameters: { "x-custom": "kept" } };
  const request = { method: "GetTask", payload: { id: "t1", tenant: "" }, agentCard: agentCard(), options };
  plugin.beforeClientRequest(request);
  assert.deepEqual(request.options.serviceParameters, { "x-custom": "kept" });
  assert.equal(plugin.aroundClientRequest(request, () => "result"), "result");
  plugin.afterClientRequest({ method: "GetTask", options, payload: { id: "t1" }, isStreamEvent: false, isFinal: true });
  assert.equal(h.spans().length, 0);
  assert.equal((await h.metrics()).length, 0);
  assert.deepEqual(warnings.messages, []);

  const serverRequest = { method: "GetTask", payload: { id: "t1", tenant: "" }, context: new ServerCallContext(), agentCard: agentCard() };
  plugin.beforeHandlerRun(serverRequest);
  plugin.afterHandlerRun({ method: "GetTask", context: serverRequest.context, payload: { id: "t1" }, isStreamEvent: false, isFinal: true });
  assert.equal(h.spans().length, 0);
});

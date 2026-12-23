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

import { context, trace } from "@opentelemetry/api";
import { Role, TaskState } from "@a2a-js/sdk";

export const SECRET_BODY = "confidential prompt body";

export function agentCard(overrides = {}) {
  return {
    name: "Test Agent",
    description: "",
    version: "1.0.0",
    provider: { url: "", organization: "" },
    documentationUrl: "",
    supportedInterfaces: [
      { url: "https://agent.example/a2a", protocolBinding: "JSONRPC", tenant: "", protocolVersion: "1.0" },
    ],
    capabilities: { extensions: [], streaming: true, pushNotifications: true, extendedAgentCard: true },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain"],
    securitySchemes: {},
    securityRequirements: [],
    skills: [],
    signatures: [],
    ...overrides,
  };
}

export function part(text = SECRET_BODY) {
  return { content: { $case: "text", value: text }, filename: "", mediaType: "text/plain", metadata: {} };
}

export function message(overrides = {}) {
  return {
    messageId: "m1",
    contextId: "c1",
    taskId: "t1",
    role: Role.ROLE_USER,
    parts: [part(), part()],
    metadata: {},
    extensions: ["https://example.test/ext/task-t"],
    referenceTaskIds: [],
    ...overrides,
  };
}

export function sendRequest(overrides = {}) {
  return { tenant: "", message: message(), configuration: undefined, metadata: {}, ...overrides };
}

export function task(overrides = {}) {
  return {
    id: "t1",
    contextId: "c1",
    status: { state: TaskState.TASK_STATE_WORKING, message: undefined, timestamp: undefined },
    artifacts: [],
    history: [],
    metadata: {},
    ...overrides,
  };
}

export function pushConfig(overrides = {}) {
  return {
    tenant: "",
    id: "cfg1",
    taskId: "t1",
    url: "https://hook.example/notify",
    token: "secret-token",
    authentication: undefined,
    ...overrides,
  };
}

export function statusEvent(state, overrides = {}) {
  return {
    payload: {
      $case: "statusUpdate",
      value: {
        taskId: "t1",
        contextId: "c1",
        status: { state, message: undefined, timestamp: undefined },
        metadata: {},
        ...overrides,
      },
    },
  };
}

export function artifactEvent(overrides = {}) {
  return {
    payload: {
      $case: "artifactUpdate",
      value: {
        taskId: "t1",
        contextId: "c1",
        artifact: {
          artifactId: "a1",
          name: "report",
          description: "ignored",
          parts: [part("chunk one"), part("chunk two")],
          metadata: {},
          extensions: [],
        },
        append: true,
        lastChunk: false,
        metadata: {},
        ...overrides,
      },
    },
  };
}

export function messageEvent(overrides = {}) {
  return {
    payload: {
      $case: "message",
      value: message({ messageId: "m-agent", role: Role.ROLE_AGENT, extensions: [], ...overrides }),
    },
  };
}

export function taskSnapshotEvent(overrides = {}) {
  return { payload: { $case: "task", value: task(overrides) } };
}

function activeSpanId() {
  return trace.getSpan(context.active())?.spanContext().spanId;
}

/**
 * A fake official `Transport`. Unary methods return fixtures; streams replay
 * the events configured in `transport.state`. Every call records the transport
 * options (including the injected service parameters) and the active span.
 */
export function fakeTransport() {
  const calls = [];
  const state = {
    streamEvents: [],
    resubscribeEvents: [],
    streamError: undefined,
    resubscribeError: undefined,
    results: {},
    activeAtCall: [],
    activeAtPull: [],
  };

  async function unary(name, params, options) {
    calls.push({ name, params, options });
    state.activeAtCall.push({ name, spanId: activeSpanId() });
    const override = state.results[name];
    if (typeof override === "function") return override(params, options);
    switch (name) {
      case "sendMessage":
      case "getTask":
      case "cancelTask":
        return task();
      case "listTasks":
        return { tasks: [], nextPageToken: "" };
      case "createTaskPushNotificationConfig":
      case "getTaskPushNotificationConfig":
        return pushConfig(params);
      case "listTaskPushNotificationConfig":
        return { configs: [], nextPageToken: "" };
      case "deleteTaskPushNotificationConfig":
        return undefined;
      case "getExtendedAgentCard":
        return agentCard();
      default:
        throw new Error(`unexpected transport call ${name}`);
    }
  }

  async function* stream(name, events, error, params, options) {
    calls.push({ name, params, options });
    state.activeAtCall.push({ name, spanId: activeSpanId() });
    for (const event of events) {
      state.activeAtPull.push({ name, spanId: activeSpanId() });
      yield event;
      state.activeAtPull.push({ name, spanId: activeSpanId() });
    }
    if (error !== undefined) throw error;
  }

  return {
    protocolName: "TestTransport",
    protocolVersion: "1.0",
    endpoint: "https://agent.example/a2a",
    calls,
    state,
    sendMessage: (params, options) => unary("sendMessage", params, options),
    getTask: (params, options) => unary("getTask", params, options),
    cancelTask: (params, options) => unary("cancelTask", params, options),
    listTasks: (params, options) => unary("listTasks", params, options),
    createTaskPushNotificationConfig: (params, options) =>
      unary("createTaskPushNotificationConfig", params, options),
    getTaskPushNotificationConfig: (params, options) =>
      unary("getTaskPushNotificationConfig", params, options),
    listTaskPushNotificationConfig: (params, options) =>
      unary("listTaskPushNotificationConfig", params, options),
    deleteTaskPushNotificationConfig: (params, options) =>
      unary("deleteTaskPushNotificationConfig", params, options),
    getExtendedAgentCard: (params, options) => unary("getExtendedAgentCard", params, options),
    sendMessageStream: (params, options) =>
      stream("sendMessageStream", state.streamEvents, state.streamError, params, options),
    resubscribeTask: (params, options) =>
      stream("resubscribeTask", state.resubscribeEvents, state.resubscribeError, params, options),
  };
}

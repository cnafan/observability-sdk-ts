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
import { SeverityNumber } from "@opentelemetry/api";
import { LogSeverity } from "../dist/index.js";
import { clean, cleanPayload } from "../dist/_attributes.js";
import { captureWarnings, createHarness, ensureContextManager } from "./helpers.mjs";

const TASK = { "extension.name": "task-t", "task.type": "diagnosis" };

test("clean and cleanPayload enforce limits, redaction, and quote preservation", () => {
  assert.equal(clean("x".repeat(3000)).length, 2048);
  assert.equal(cleanPayload("x".repeat(20000)).length, 16384);
  assert.equal(clean("x".repeat(3000), false).length, 2048);
  assert.equal(cleanPayload('{"token":"private-value","message":"ok"}'), '{"token":"[REDACTED]","message":"ok"}');
  assert.equal(clean('{"token":"abc123"}').includes("abc123"), false);
  assert.equal(clean("Authorization: Bearer abc123").includes("abc123"), false);
  assert.equal(clean("password=\"hello world\" token='foo bar'"), "password=[REDACTED] token=[REDACTED]");
  assert.equal(clean("https://user:password@example.com/path?token=123"), "https://example.com/path");
  assert.equal(clean("https://user:password@example.com/path?token=123", false), "https://user:password@example.com/path?token=123");
  assert.equal(clean("token=private-value", false), "token=private-value");
  assert.equal(clean("http://[invalid"), "[REDACTED_URL]");
});

test("payload policy omits A2A request/response and message bodies without changing other logs", async (t) => {
  ensureContextManager();
  const restricted = createHarness({ captureA2aPayloads: false });
  t.after(() => restricted.close());
  const o = restricted.observe;
  const span = o.trace("SendMessage", "CLIENT", {
    "extension.name": "task-t",
    "task.type": "test",
    "request": "request-secret",
    "operation.name": "SendMessage",
  });
  assert.equal(span.valid, true);
  span.attributes({ "response": "response-secret" });
  o.log("message", "INFO", "message-secret", TASK, { span });
  o.log("workflow", "INFO", "workflow-secret", {
    "workflow.id": "wf-1",
    "workflow.type": "test",
    "workflow.status": "running",
  });
  o.logRecord("INFO", "general-body", {});
  span.end();

  const spanData = restricted.spans()[0];
  assert.equal(spanData.attributes["gen_ai.agent.a2a.request"], undefined);
  assert.equal(spanData.attributes["gen_ai.agent.a2a.response"], undefined);
  assert.equal(spanData.attributes["gen_ai.agent.a2at.task.type"], "test");
  const logs = restricted.logs();
  assert.equal(logs.length, 3);
  assert.equal(logs[0].eventName, "message");
  assert.equal(logs[0].body, "[REDACTED]");
  assert.equal(logs[1].body, "workflow-secret");
  assert.equal(logs[2].body, "general-body");

  const rejected = o.trace("SendMessage", "CLIENT", { ...TASK, "request": 123 });
  assert.equal(rejected.valid, false);
  rejected.end();
  assert.equal(restricted.spans().length, 1);
});

test("redaction is opt-in and applies to structured attributes, logs, and exception messages", async (t) => {
  ensureContextManager();
  const plain = createHarness();
  t.after(() => plain.close());
  const redacted = createHarness({ redactSensitiveData: true });
  t.after(() => redacted.close());

  for (const [h, isRedacted] of [[plain, false], [redacted, true]]) {
    const o = h.observe;
    const span = o.trace("SendMessage", "CLIENT", {
      ...TASK,
      "request": "password=synthetic-request",
      "response": "token=synthetic-response",
    });
    span.error(new Error("password=synthetic-exception"));
    o.logRecord("INFO", "password=synthetic-body", { "api_key": "synthetic-key", "safe": "value" });
    span.end();
    const spanData = h.spans()[0];
    const request = spanData.attributes["gen_ai.agent.a2a.request"];
    assert.equal(request.includes("synthetic-request"), !isRedacted);
    assert.equal(spanData.attributes["gen_ai.agent.a2a.response"].includes("synthetic-response"), !isRedacted);
    const exceptionMessage = spanData.events[0].attributes["exception.message"];
    assert.equal(exceptionMessage.includes("synthetic-exception"), !isRedacted);
    const log = h.logs()[0];
    assert.equal(log.body.includes("synthetic-body"), !isRedacted);
    assert.equal(String(log.attributes["api_key"]).includes("synthetic-key"), !isRedacted);
    assert.equal(log.attributes["safe"], "value");
    if (isRedacted) {
      assert.equal(request, "password=[REDACTED]");
      assert.equal(log.attributes["api_key"], "[REDACTED]");
      assert.equal(exceptionMessage, "password=[REDACTED]");
    }
  }
});

test("A2A payloads keep long content while redacting trailing credentials", async (t) => {
  ensureContextManager();
  const h = createHarness({ redactSensitiveData: true });
  t.after(() => h.close());
  const o = h.observe;
  const payload = "prefix " + "x".repeat(3000) + " token=private-value";
  const span = o.trace("SendMessage", "CLIENT", { ...TASK, "request": payload });
  o.log("message", "INFO", payload, TASK, { span });
  span.end();
  const actual = h.spans()[0].attributes["gen_ai.agent.a2a.request"];
  assert.ok(actual.length > 3000);
  assert.equal(actual.includes("private-value"), false);
  const body = h.logs()[0].body;
  assert.ok(body.length > 3000);
  assert.equal(body.includes("private-value"), false);
});

test("structured logs validate names, required fields, bodies, and contexts", async (t) => {
  ensureContextManager();
  const h = createHarness({ redactSensitiveData: true });
  t.after(() => h.close());
  const warnings = captureWarnings();
  t.after(() => warnings.restore());
  const o = h.observe;

  const span = o.trace("SendMessage", "SERVER", TASK);
  o.log("message", "INFO", "token=synthetic-token https://u:p@example.com/path?token=x", TASK, { span });
  o.log("workflow", "INFO", "workflow started", {
    "workflow.id": "wf-1",
    "workflow.type": "diagnosis",
    "workflow.status": "running",
    "business.domain": "transport",
    "workflow.automated": true,
  }, { context: span.context });
  o.log("step", "INFO", "step started", {
    "workflow.step.name": "collect",
    "workflow.step.id": "step-1",
    "workflow.step.status": "active",
    "workflow.step.automated": false,
  });
  o.log("substep", "INFO", "substep started", {
    "gen_ai.agent.name": "diagnosis-agent",
    "substep.name": "retrieve",
    "substep.status": "active",
    "substep.automated": false,
  });
  o.log("agent.lcm", "INFO", "agent online", {
    "gen_ai.agent.name": "diagnosis-agent",
    "agent.role": "diagnosis",
    "agent.skills": ["retrieve", "reason"],
    "agent.state": "online",
  });
  o.log("message", "ERROR", "task failed", { ...TASK, "task.status": "failed" });
  o.log("message", "WARN", "auth denied", { "extension.name": "authorization-t", "authorization.stage": "execute", "authorization.result": "denied" });
  span.end();

  const logs = h.logs();
  assert.equal(logs.length, 7);
  assert.equal(logs[0].eventName, "message");
  assert.equal(logs[0].spanContext.traceId, span.spanContextInfo.traceId);
  assert.equal(logs[0].spanContext.spanId, span.spanContextInfo.spanId);
  assert.equal(logs[0].body.includes("synthetic-token"), false);
  assert.equal(logs[0].body.includes("u:p"), false);
  assert.equal(logs[0].body.includes("?token"), false);
  assert.equal(logs[1].eventName, "workflow");
  assert.equal(logs[1].spanContext.traceId, span.spanContextInfo.traceId);
  assert.equal(logs[1].attributes["gen_ai.agent.a2at.workflow.automated"], true);
  assert.equal(logs[2].eventName, "step");
  assert.equal(logs[2].attributes["gen_ai.agent.a2at.workflow.step.automated"], false);
  assert.equal(logs[3].eventName, "substep");
  assert.deepEqual(logs[4].attributes["gen_ai.agent.a2at.agent.skills"], ["retrieve", "reason"]);
  assert.equal(logs[4].attributes["gen_ai.agent.a2at.agent.state"], "online");
  assert.equal(logs[5].attributes["gen_ai.agent.a2at.task.status"], "failed");
  assert.equal(logs[6].attributes["gen_ai.agent.a2at.authorization.result"], "denied");

  o.log("message", "INFO", "no extension", { "task.status": "failed" });
  o.log("message", "INFO", "unknown extension", { "extension.name": "unknown" });
  o.log("unknown", "INFO", "body", TASK);
  o.log("message", "INFO", "missing required", { "extension.name": "task-t" });
  o.log("message", "INFO", "wrong extension field", { "extension.name": "task-t", "task.type": "x", "notification.result": "sent" });
  o.log("message", "NOPE", "body", TASK);
  o.log("message", "INFO", "both", TASK, { span, context: span.context });
  o.log("message", "INFO", null, TASK);
  o.log("workflow", "INFO", "invalid", { "workflow.id": "wf-1", "workflow.type": "x", "workflow.status": "running", "agent.state": "online" });
  assert.equal(h.logs().length, 7);
  assert.match(warnings.messages.join("\n"), /reason=INVALID_EXTENSION/);
  assert.match(warnings.messages.join("\n"), /reason=UNKNOWN_SIGNAL/);
  assert.match(warnings.messages.join("\n"), /reason=MISSING_REQUIRED_ATTRIBUTE/);
  assert.match(warnings.messages.join("\n"), /reason=INVALID_ARGUMENT/);
  assert.match(warnings.messages.join("\n"), /reason=INVALID_ATTRIBUTE/);
});

test("general logs accept supported attribute types and reject invalid ones", async (t) => {
  const h = createHarness();
  t.after(() => h.close());
  const warnings = captureWarnings();
  t.after(() => warnings.restore());
  const o = h.observe;
  o.logRecord("INFO", "body", {
    "flag": true,
    "count": 42,
    "ratio": 0.5,
    "items": ["a", "b"],
    "text": "value",
  });
  o.logRecord("INFO", "null attributes", null);
  const record = h.logs()[0];
  assert.equal(record.attributes["flag"], true);
  assert.equal(record.attributes["count"], 42);
  assert.equal(record.attributes["ratio"], 0.5);
  assert.deepEqual(record.attributes["items"], ["a", "b"]);
  assert.equal(record.attributes["text"], "value");
  assert.equal(h.logs().length, 2);

  const invalid = [
    { "": "value" },
    { "   ": "value" },
    { "key": null },
    { "key": undefined },
    { "key": Number.NaN },
    { "key": Number.POSITIVE_INFINITY },
    { "key": Number.MAX_SAFE_INTEGER + 1 },
    { "key": { nested: true } },
    { "key": ["a", 1] },
    { "key": 1n },
  ];
  for (const attributes of invalid) o.logRecord("INFO", "body", attributes);
  assert.equal(h.logs().length, 2);
  assert.equal(warnings.messages.length, invalid.length);
  for (const message of warnings.messages) {
    assert.match(message, /^Observation general_log rejected reason=/);
  }
});

test("general log records honor eventName, timestamp, exception, and context", async (t) => {
  ensureContextManager();
  const h = createHarness({ redactSensitiveData: true });
  t.after(() => h.close());
  const o = h.observe;
  const span = o.trace("workflow", "INTERNAL", {
    "workflow.id": "wf-1",
    "workflow.type": "diagnosis",
    "workflow.status": "running",
  });
  const timestamp = new Date("2026-11-24T01:02:03Z");
  o.logRecord("INFO", "Task completed", {
    "logger.name": "a2a-t-server",
    "thread.name": "worker-1",
    "exception.message": "task not found",
  }, {
    eventName: "task.completed",
    timestamp,
    exception: new Error("task not found"),
    context: span.context,
  });
  o.logRecord("INFO", "blank event", {}, { eventName: "   " });
  o.logRecord("INFO", "secret body password=synthetic-body", { "api_key": "synthetic-key", "message": "token=synthetic-token", "db.password": "synthetic-pass" });
  span.end();

  const logs = h.logs();
  assert.equal(logs.length, 3);
  const record = logs[0];
  assert.equal(record.eventName, "task.completed");
  assert.equal(record.body, "Task completed");
  assert.equal(record.severityText, "INFO");
  assert.equal(record.severityNumber, SeverityNumber.INFO);
  assert.equal(record.attributes["logger.name"], "a2a-t-server");
  assert.equal(record.attributes["exception.type"], "Error");
  assert.equal(record.attributes["exception.message"], "Error: task not found");
  assert.equal(record.attributes["exception.stacktrace"], undefined);
  assert.equal(record.hrTime[0] * 1000 + Math.floor(record.hrTime[1] / 1e6), timestamp.getTime());
  assert.equal(record.spanContext.traceId, span.spanContextInfo.traceId);
  assert.equal(logs[1].eventName, undefined);
  assert.equal(logs[1].body, "blank event");
  const secret = logs[2];
  assert.equal(secret.body.includes("synthetic-body"), false);
  assert.equal(secret.attributes["api_key"], "[REDACTED]");
  assert.equal(secret.attributes["db.password"], "[REDACTED]");
  assert.equal(secret.attributes["message"], "token=[REDACTED]");
});

test("general log records reject invalid options and mask sensitive keys only when redacting", async (t) => {
  const plain = createHarness();
  t.after(() => plain.close());
  const redacted = createHarness({ redactSensitiveData: true });
  t.after(() => redacted.close());
  plain.observe.logRecord("INFO", "body", { "authorization": "Bearer synthetic-auth", "api_key": "synthetic-key", "db.password": "synthetic-pass" });
  redacted.observe.logRecord("INFO", "body", { "authorization": "Bearer synthetic-auth", "api_key": "synthetic-key", "db.password": "synthetic-pass" });
  redacted.observe.logRecord("INFO", "body", { "secret": { "token": "x" } });
  const plainAttrs = plain.logs()[0].attributes;
  assert.equal(plainAttrs["authorization"], "Bearer synthetic-auth");
  assert.equal(plainAttrs["api_key"], "synthetic-key");
  const redactedAttrs = redacted.logs()[0].attributes;
  assert.equal(redactedAttrs["authorization"], "[REDACTED]");
  assert.equal(redactedAttrs["api_key"], "[REDACTED]");
  assert.equal(redactedAttrs["db.password"], "[REDACTED]");
  assert.equal(redacted.logs()[1].attributes["secret"], "[REDACTED]");

  const h = createHarness();
  t.after(() => h.close());
  const o = h.observe;
  o.logRecord("INFO", "body", {}, { eventName: 42 });
  o.logRecord("INFO", "body", {}, { timestamp: new Date("invalid") });
  o.logRecord("INFO", "body", {}, { timestamp: "2026-11-24" });
  o.logRecord("INFO", "body", {}, { exception: "boom" });
  o.logRecord("INFO", "body", {}, { context: {} });
  o.logRecord("NOPE", "body", {});
  o.logRecord("INFO", 42, {});
  assert.equal(h.logs().length, 0);
});

test("severity values map to OpenTelemetry severity numbers", async (t) => {
  const h = createHarness();
  t.after(() => h.close());
  const expected = [
    [LogSeverity.TRACE, SeverityNumber.TRACE, "TRACE"],
    [LogSeverity.DEBUG, SeverityNumber.DEBUG, "DEBUG"],
    [LogSeverity.INFO, SeverityNumber.INFO, "INFO"],
    [LogSeverity.WARN, SeverityNumber.WARN, "WARN"],
    [LogSeverity.ERROR, SeverityNumber.ERROR, "ERROR"],
    [LogSeverity.FATAL, SeverityNumber.FATAL, "FATAL"],
  ];
  for (const [severity, number, text] of expected) {
    h.observe.logRecord(severity, "body", {});
    const record = h.logs().at(-1);
    assert.equal(record.severityNumber, number);
    assert.equal(record.severityText, text);
  }
  h.observe.logRecord("info", "lowercase", {});
  assert.equal(h.logs().at(-1).severityText, "INFO");
  assert.equal(h.logs().length, 7);
});

test("null optional span, context, eventName, timestamp, and exception fall back to defaults", async (t) => {
  ensureContextManager();
  const h = createHarness();
  t.after(() => h.close());
  const o = h.observe;
  const span = o.trace("SendMessage", "SERVER", TASK, null);
  assert.equal(span.valid, true);
  o.log("message", "INFO", "body", TASK, { span: null, context: null });
  o.logRecord("INFO", "body", {}, { eventName: null, timestamp: null, exception: null, context: null });
  o.metric("task.duration", 1, { "task.type": "diagnosis" }, { span: null, context: null });
  span.end();
  assert.equal(h.spans().length, 1);
  assert.equal(h.logs().length, 2);
  assert.equal(h.logs()[1].eventName, undefined);
  assert.equal((await h.metrics()).length, 1);
});

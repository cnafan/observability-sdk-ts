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
import { context, SpanKind, trace } from "@opentelemetry/api";
import { ExportResultCode } from "@opentelemetry/core";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { A2AStreamCancellation, ObservabilitySdk, TaskTraceContext, TraceContextPropagation } from "../dist/index.js";
import { SdkConfig } from "../dist/config.js";
import { ensureContextManager } from "./helpers.mjs";

const TRACE_ID = "0123456789abcdef0123456789abcdef";
const SPAN_ID = "0123456789abcdef";

function spanCarrier() {
  const parent = trace.wrapSpanContext({
    traceId: TRACE_ID,
    spanId: SPAN_ID,
    traceFlags: 1,
    isRemote: true,
  });
  const carrier = {};
  const withParent = trace.setSpan(context.active(), parent);
  TraceContextPropagation.inject(withParent, carrier);
  return { parent, carrier };
}

function tracingProvider() {
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
  return { exporter, provider };
}

test("extract starts from ROOT_CONTEXT and returns root without valid headers", async (t) => {
  ensureContextManager();
  const { exporter, provider } = tracingProvider();
  t.after(() => provider.shutdown());
  const tracer = provider.getTracer("test");
  const active = tracer.startSpan("active");
  const { carrier } = spanCarrier();
  context.with(trace.setSpan(context.active(), active), () => {
    const extracted = TraceContextPropagation.extract(carrier);
    const remote = trace.getSpan(extracted).spanContext();
    assert.equal(remote.traceId, TRACE_ID);
    assert.equal(remote.spanId, SPAN_ID);
    assert.equal(remote.isRemote, true);
    assert.equal(trace.getSpan(TraceContextPropagation.extract({})), undefined);
    assert.equal(trace.getSpan(TraceContextPropagation.extract({ traceparent: "invalid" })), undefined);
    assert.equal(trace.getSpan(TraceContextPropagation.extract({ traceparent: `00-${TRACE_ID}-${SPAN_ID}-01` })).spanContext().spanId, SPAN_ID);
  });
  active.end();
  assert.equal(exporter.getFinishedSpans().length, 1);
});

test("runWithExtracted and wrap restore worker context after sync and async work", async (t) => {
  ensureContextManager();
  const { exporter, provider } = tracingProvider();
  t.after(() => provider.shutdown());
  const tracer = provider.getTracer("test");
  const { parent, carrier } = spanCarrier();

  const result = await TraceContextPropagation.runWithExtracted(carrier, async () => {
    const child = tracer.startSpan("server");
    assert.equal(child.parentSpanContext.spanId, SPAN_ID);
    await new Promise((resolve) => setTimeout(resolve, 5));
    child.end();
    return "ok";
  });
  assert.equal(result, "ok");
  assert.equal(trace.getSpan(context.active()), undefined);

  let captured;
  const root = tracer.startSpan("root");
  context.with(trace.setSpan(context.active(), root), () => {
    captured = TraceContextPropagation.capture();
  });
  assert.equal(trace.getSpan(captured).spanContext().spanId, root.spanContext().spanId);
  const wrapped = TraceContextPropagation.wrap(captured, (value, suffix) => {
    const child = tracer.startSpan("wrapped-child");
    const parentId = child.parentSpanContext.spanId;
    child.end();
    return `${value}${suffix}:${parentId}`;
  });
  assert.equal(wrapped("a", "b"), `ab:${root.spanContext().spanId}`);
  assert.equal(trace.getSpan(context.active()), undefined);
  const asyncWrapped = TraceContextPropagation.wrap(captured, async () => {
    await Promise.resolve();
    const child = tracer.startSpan("async-wrapped-child");
    const parentId = child.parentSpanContext.spanId;
    child.end();
    return parentId;
  });
  assert.equal(await asyncWrapped(), root.spanContext().spanId);
  assert.equal(trace.getSpan(context.active()), undefined);
  root.end();
  assert.equal(exporter.getFinishedSpans().length, 4);
  assert.ok(parent);
});

test("inject overloads accept explicit context, carrier, and setter", () => {
  ensureContextManager();
  const { parent } = spanCarrier();
  const explicit = trace.setSpan(context.active(), parent);
  const carrier = {};
  assert.equal(TraceContextPropagation.inject(explicit, carrier), carrier);
  assert.equal(carrier.traceparent, `00-${TRACE_ID}-${SPAN_ID}-01`);
  const calls = [];
  const custom = {};
  const setter = {
    set(target, key, value) {
      calls.push([key, value]);
      target[key] = value;
    },
  };
  TraceContextPropagation.inject(explicit, custom, setter);
  assert.ok(calls.some(([key]) => key === "traceparent"));
  assert.equal(custom.traceparent, carrier.traceparent);
  const current = {};
  TraceContextPropagation.inject(current);
  assert.equal(current.traceparent, undefined);
  assert.throws(() => TraceContextPropagation.inject(null), TypeError);
  assert.throws(() => TraceContextPropagation.inject(explicit, null), TypeError);
});

test("extractToCurrent attaches the extracted context and restores the previous one", () => {
  ensureContextManager();
  const { parent } = spanCarrier();
  const workerSpan = trace.wrapSpanContext({
    traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    spanId: "aaaaaaaaaaaaaaaa",
    traceFlags: 1,
    isRemote: false,
  });
  const worker = trace.setSpan(context.active(), workerSpan);
  context.with(worker, () => {
    const scope = TraceContextPropagation.extractToCurrent({ traceparent: `00-${TRACE_ID}-${SPAN_ID}-01` });
    const active = trace.getSpan(context.active()).spanContext();
    assert.equal(active.traceId, TRACE_ID);
    assert.equal(active.spanId, SPAN_ID);
    scope.dispose();
    assert.equal(trace.getSpan(context.active()).spanContext().traceId, workerSpan.spanContext().traceId);
    const noHeaders = TraceContextPropagation.extractToCurrent({});
    assert.equal(trace.getSpan(context.active()).spanContext().traceId, workerSpan.spanContext().traceId);
    noHeaders.dispose();
  });
  assert.ok(parent);
});

test("TaskTraceContext captures only W3C headers, validates, freezes, and restores remotely", async (t) => {
  ensureContextManager();
  const { exporter, provider } = tracingProvider();
  t.after(() => provider.shutdown());
  const tracer = provider.getTracer("test");
  const parent = trace.wrapSpanContext({
    traceId: TRACE_ID,
    spanId: SPAN_ID,
    traceFlags: 1,
    isRemote: false,
  });
  const parentContext = trace.setSpan(context.active(), parent);
  let captured;
  context.with(parentContext, () => {
    captured = TaskTraceContext.capture();
  });
  assert.ok(captured);
  assert.deepEqual(Object.keys(captured.headers), ["traceparent"]);
  assert.equal(captured.headers.traceparent, `00-${TRACE_ID}-${SPAN_ID}-01`);
  assert.equal(Object.isFrozen(captured.headers), true);
  assert.throws(() => { captured.headers.traceparent = "changed"; }, TypeError);
  const restored = captured.restore();
  const remote = trace.getSpan(restored).spanContext();
  assert.equal(remote.traceId, TRACE_ID);
  assert.equal(remote.spanId, SPAN_ID);
  assert.equal(remote.isRemote, true);
  const child = tracer.startSpan("child", {}, restored);
  assert.equal(child.parentSpanContext.spanId, SPAN_ID);
  child.end();

  const fromHeaders = TaskTraceContext.fromHeaders({
    traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
    tracestate: "rojo=00f067aa0ba902b7",
    authorization: "synthetic-secret",
    baggage: "secret=1",
    task_id: "task-1",
  });
  assert.ok(fromHeaders);
  assert.equal(JSON.stringify(fromHeaders.headers).includes("synthetic-secret"), false);
  assert.equal(JSON.stringify(fromHeaders.headers).includes("secret=1"), false);
  assert.equal(Object.hasOwn(fromHeaders.headers, "task_id"), false);
  assert.equal(fromHeaders.headers.tracestate, "rojo=00f067aa0ba902b7");
  assert.equal(trace.getSpan(fromHeaders.restore()).spanContext().traceId, TRACE_ID);

  const active = trace.wrapSpanContext({
    traceId: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    spanId: "bbbbbbbbbbbbbbbb",
    traceFlags: 1,
    isRemote: false,
  });
  context.with(trace.setSpan(context.active(), active), () => {
    const fromActive = TaskTraceContext.capture();
    assert.ok(fromActive);
    assert.equal(fromActive.headers.traceparent, `00-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb-bbbbbbbbbbbbbbbb-01`);
  });
  assert.equal(TaskTraceContext.capture(context.active()), undefined);
  assert.equal(TaskTraceContext.capture(), undefined);
  assert.equal(TaskTraceContext.fromHeaders({}), undefined);
  assert.equal(TaskTraceContext.fromHeaders({ traceparent: "invalid" }), undefined);
  assert.equal(TaskTraceContext.fromHeaders({ authorization: "synthetic-secret" }), undefined);
  assert.throws(() => TaskTraceContext.fromHeaders(null), TypeError);
  assert.equal(exporter.getFinishedSpans().length, 1);
});

test("A2AStreamCancellation marks only cancelled server stream end spans", async (t) => {
  ensureContextManager();
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new A2AStreamCancellation(), new SimpleSpanProcessor({ exporter })],
  });
  t.after(() => provider.shutdown());
  const tracer = provider.getTracer("official");
  const scope = A2AStreamCancellation.makeCurrent("Task-T");
  const cancelled = tracer.startSpan("SendStreamingMessage-end", { kind: SpanKind.SERVER });
  cancelled.end();
  const unrelated = tracer.startSpan("unrelated", { kind: SpanKind.SERVER });
  unrelated.end();
  const client = tracer.startSpan("SendStreamingMessage-end", { kind: SpanKind.CLIENT });
  client.end();
  scope.dispose();
  const outside = tracer.startSpan("SendStreamingMessage-end", { kind: SpanKind.SERVER });
  outside.end();
  const unknownScope = A2AStreamCancellation.makeCurrent("unknown");
  const unknown = tracer.startSpan("SendStreamingMessage-end", { kind: SpanKind.SERVER });
  unknown.end();
  unknownScope.dispose();

  const spans = exporter.getFinishedSpans();
  const byOrder = (name, kind) => spans.find((span) => span.name === name && span.kind === kind);
  const cancelledSpan = byOrder("SendStreamingMessage-end", SpanKind.SERVER);
  assert.equal(cancelledSpan.attributes["gen_ai.agent.a2a.operation.name"], "SendStreamingMessage");
  assert.equal(cancelledSpan.attributes["a2a.stream.cancelled"], true);
  assert.equal(cancelledSpan.attributes["gen_ai.agent.a2at.extension.name"], "task-t");
  const unrelatedSpan = spans.find((span) => span.name === "unrelated");
  assert.equal(unrelatedSpan.attributes["a2a.stream.cancelled"], undefined);
  const clientSpan = spans.find((span) => span.kind === SpanKind.CLIENT);
  assert.equal(clientSpan.attributes["a2a.stream.cancelled"], undefined);
  const serverEnds = spans.filter((span) => span.name === "SendStreamingMessage-end" && span.kind === SpanKind.SERVER);
  assert.equal(serverEnds.length, 3);
  assert.equal(serverEnds[1].attributes["a2a.stream.cancelled"], undefined);
  assert.equal(serverEnds[2].attributes["a2a.stream.cancelled"], true);
  assert.equal(serverEnds[2].attributes["gen_ai.agent.a2at.extension.name"], undefined);
});

test("ObservabilitySdk registers the cancellation processor automatically", async () => {
  ensureContextManager();
  const exported = [];
  const traceExporter = {
    export(spans, callback) {
      exported.push(...spans);
      callback({ code: ExportResultCode.SUCCESS });
    },
    forceFlush() { return Promise.resolve(); },
    shutdown() { return Promise.resolve(); },
  };
  const metricExporter = {
    export(_metrics, callback) { callback({ code: ExportResultCode.SUCCESS }); },
    forceFlush() { return Promise.resolve(); },
    shutdown() { return Promise.resolve(); },
  };
  const logExporter = {
    export(_logs, callback) { callback({ code: ExportResultCode.SUCCESS }); },
    forceFlush() { return Promise.resolve(); },
    shutdown() { return Promise.resolve(); },
  };
  const config = new SdkConfig({
    endpoint: "http://127.0.0.1:4317",
    protocol: "grpc",
    serviceName: "cancel-test",
    metricIntervalMillis: 3_600_000,
    spanBatch: { scheduleDelayMillis: 3_600_000, exportTimeoutMillis: 2000 },
  }).resolve({});
  const sdk = new ObservabilitySdk(config, {
    traces: traceExporter,
    metrics: metricExporter,
    logs: logExporter,
  });
  try {
    const scope = A2AStreamCancellation.makeCurrent("task-t");
    const span = sdk.getTracerProvider().getTracer("official").startSpan("SendStreamingMessage-end", { kind: SpanKind.SERVER });
    span.end();
    scope.dispose();
    assert.equal(await sdk.flush(2000), true);
    assert.equal(exported.length, 1);
    assert.equal(exported[0].attributes["a2a.stream.cancelled"], true);
    assert.equal(exported[0].attributes["gen_ai.agent.a2at.extension.name"], "task-t");
  } finally {
    await sdk.close();
  }
});

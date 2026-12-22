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
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { TaskTraceContext, TraceContextPropagation } from "../dist/index.js";

const TRACE_ID = "0123456789abcdef0123456789abcdef";
const SPAN_ID = "0123456789abcdef";

function ensureContextManager() {
  const manager = new AsyncLocalStorageContextManager();
  if (context.setGlobalContextManager(manager)) manager.enable();
}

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

test("wrapConsumer and wrapBiConsumer pass arguments, restore workers, and restore after errors", async (t) => {
  ensureContextManager();
  const { exporter, provider } = tracingProvider();
  t.after(() => provider.shutdown());
  const tracer = provider.getTracer("test");
  const capturedSpan = tracer.startSpan("captured");
  const workerSpan = tracer.startSpan("worker");
  const captured = trace.setSpan(context.active(), capturedSpan);
  const worker = trace.setSpan(context.active(), workerSpan);
  const activeSpanId = () => trace.getSpan(context.active())?.spanContext().spanId;

  const values = [];
  const consumer = TraceContextPropagation.wrapConsumer(captured, (value) => {
    values.push(value);
    assert.equal(activeSpanId(), capturedSpan.spanContext().spanId);
    const child = tracer.startSpan("consumer-child");
    assert.equal(child.parentSpanContext.spanId, capturedSpan.spanContext().spanId);
    child.end();
  });
  context.with(worker, () => {
    consumer("first");
    assert.equal(activeSpanId(), workerSpan.spanContext().spanId);
    const failing = TraceContextPropagation.wrapConsumer(captured, () => {
      assert.equal(activeSpanId(), capturedSpan.spanContext().spanId);
      throw new Error("consumer failure");
    });
    assert.throws(() => failing("boom"), /consumer failure/);
    assert.equal(activeSpanId(), workerSpan.spanContext().spanId);
  });
  assert.deepEqual(values, ["first"]);

  const asyncConsumer = TraceContextPropagation.wrapConsumer(captured, async (value) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(value, "async");
    assert.equal(activeSpanId(), capturedSpan.spanContext().spanId);
    const child = tracer.startSpan("async-consumer-child");
    assert.equal(child.parentSpanContext.spanId, capturedSpan.spanContext().spanId);
    child.end();
  });
  await context.with(worker, async () => {
    await asyncConsumer("async");
    assert.equal(activeSpanId(), workerSpan.spanContext().spanId);
  });

  const pairs = [];
  const biConsumer = TraceContextPropagation.wrapBiConsumer(captured, (first, second) => {
    pairs.push([first, second]);
    assert.equal(activeSpanId(), capturedSpan.spanContext().spanId);
    const child = tracer.startSpan("biconsumer-child");
    assert.equal(child.parentSpanContext.spanId, capturedSpan.spanContext().spanId);
    child.end();
  });
  context.with(worker, () => {
    biConsumer("a", 2);
    assert.equal(activeSpanId(), workerSpan.spanContext().spanId);
    const failing = TraceContextPropagation.wrapBiConsumer(captured, () => {
      throw new Error("biconsumer failure");
    });
    assert.throws(() => failing("a", "b"), /biconsumer failure/);
    assert.equal(activeSpanId(), workerSpan.spanContext().spanId);
  });
  assert.deepEqual(pairs, [["a", 2]]);
  capturedSpan.end();
  workerSpan.end();
  assert.equal(exporter.getFinishedSpans().length, 5);
});

test("wrapExecutor captures the active context at each execute call and restores workers", async (t) => {
  ensureContextManager();
  const { exporter, provider } = tracingProvider();
  t.after(() => provider.shutdown());
  const tracer = provider.getTracer("test");
  const firstSpan = tracer.startSpan("first");
  const secondSpan = tracer.startSpan("second");
  const workerSpan = tracer.startSpan("worker");
  const first = trace.setSpan(context.active(), firstSpan);
  const second = trace.setSpan(context.active(), secondSpan);
  const worker = trace.setSpan(context.active(), workerSpan);
  const activeSpanId = () => trace.getSpan(context.active())?.spanContext().spanId;
  const queued = [];
  const executor = TraceContextPropagation.wrapExecutor({
    execute(task) {
      queued.push(task);
    },
  });

  context.with(first, () => {
    executor.execute(() => {
      assert.equal(activeSpanId(), firstSpan.spanContext().spanId);
      const child = tracer.startSpan("first-child");
      assert.equal(child.parentSpanContext.spanId, firstSpan.spanContext().spanId);
      child.end();
    });
    executor.execute(() => {
      assert.equal(activeSpanId(), firstSpan.spanContext().spanId);
      throw new Error("executor task failure");
    });
  });
  context.with(second, () => {
    executor.execute(() => {
      assert.equal(activeSpanId(), secondSpan.spanContext().spanId);
      const child = tracer.startSpan("second-child");
      assert.equal(child.parentSpanContext.spanId, secondSpan.spanContext().spanId);
      child.end();
    });
  });
  assert.equal(queued.length, 3);
  context.with(worker, () => {
    queued[0]();
    assert.equal(activeSpanId(), workerSpan.spanContext().spanId);
    assert.throws(() => queued[1](), /executor task failure/);
    assert.equal(activeSpanId(), workerSpan.spanContext().spanId);
    queued[2]();
    assert.equal(activeSpanId(), workerSpan.spanContext().spanId);
  });
  assert.equal(activeSpanId(), undefined);
  firstSpan.end();
  secondSpan.end();
  workerSpan.end();
  assert.equal(exporter.getFinishedSpans().length, 5);
});

test("propagation callback and executor helpers reject invalid arguments", () => {
  const captured = TraceContextPropagation.capture();
  for (const invalid of [undefined, null, {}, "context"]) {
    assert.throws(() => TraceContextPropagation.wrapConsumer(invalid, () => {}), {
      message: "context is required",
    });
    assert.throws(() => TraceContextPropagation.wrapBiConsumer(invalid, () => {}), {
      message: "context is required",
    });
  }
  for (const invalid of [undefined, null, {}, "callback"]) {
    assert.throws(() => TraceContextPropagation.wrapConsumer(captured, invalid), {
      message: "callback is required",
    });
    assert.throws(() => TraceContextPropagation.wrapBiConsumer(captured, invalid), {
      message: "callback is required",
    });
  }
  for (const invalid of [undefined, null, {}, { execute: "not-a-function" }, "executor"]) {
    assert.throws(() => TraceContextPropagation.wrapExecutor(invalid), {
      message: "executor is required",
    });
  }
  const wrapped = TraceContextPropagation.wrapExecutor({ execute(task) { task(); } });
  assert.throws(() => wrapped.execute(null), { message: "task is required" });
  assert.throws(() => wrapped.execute("task"), { message: "task is required" });
});

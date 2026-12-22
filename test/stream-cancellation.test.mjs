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
import { context, SpanKind } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { ExportResultCode } from "@opentelemetry/core";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { SdkConfig } from "../dist/config.js";
import { A2AStreamCancellation, ObservabilitySdk } from "../dist/index.js";

function ensureContextManager() {
  const manager = new AsyncLocalStorageContextManager();
  if (context.setGlobalContextManager(manager)) manager.enable();
}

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

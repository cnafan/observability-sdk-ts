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

import { context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemoryLogRecordExporter, LoggerProvider, SimpleLogRecordProcessor } from "@opentelemetry/sdk-logs";
import { MeterProvider, MetricReader } from "@opentelemetry/sdk-metrics";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { Observability } from "../dist/observability.js";

export class CollectingMetricReader extends MetricReader {
  async onShutdown() {}
  async onForceFlush() {}
}

/** Installs the async-hooks context manager once for this test process. */
export function ensureContextManager() {
  const manager = new AsyncLocalStorageContextManager();
  if (context.setGlobalContextManager(manager)) manager.enable();
}

/** Creates an Observability facade backed only by in-memory providers. */
export function createHarness(options = {}) {
  const spanExporter = new InMemorySpanExporter();
  const logExporter = new InMemoryLogRecordExporter();
  const metricReader = new CollectingMetricReader();
  const tracerProvider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: spanExporter })],
  });
  const meterProvider = new MeterProvider({ readers: [metricReader] });
  const loggerProvider = new LoggerProvider({
    processors: [new SimpleLogRecordProcessor({ exporter: logExporter })],
  });
  const state = { enabled: options.enabled ?? true };
  const observe = new Observability(
    tracerProvider.getTracer("test"),
    meterProvider.getMeter("test"),
    loggerProvider.getLogger("test"),
    () => state.enabled,
    undefined,
    {
      captureA2aPayloads: options.captureA2aPayloads ?? true,
      redactSensitiveData: options.redactSensitiveData ?? false,
    },
  );
  return {
    observe,
    state,
    spanExporter,
    logExporter,
    metricReader,
    tracerProvider,
    meterProvider,
    loggerProvider,
    spans() {
      return spanExporter.getFinishedSpans();
    },
    logs() {
      return logExporter.getFinishedLogRecords();
    },
    async metrics() {
      const { resourceMetrics } = await metricReader.collect();
      return resourceMetrics.scopeMetrics.flatMap((scope) => scope.metrics);
    },
    async close() {
      await Promise.allSettled([
        tracerProvider.shutdown(),
        meterProvider.shutdown(),
        loggerProvider.shutdown(),
      ]);
    },
  };
}

/** Intercepts console.warn and records the emitted messages. */
export function captureWarnings() {
  const messages = [];
  const original = console.warn;
  console.warn = (...args) => {
    messages.push(args.map((value) => String(value)).join(" "));
  };
  return {
    messages,
    restore() {
      console.warn = original;
    },
  };
}

export function attr(attributes, key) {
  return attributes[key];
}

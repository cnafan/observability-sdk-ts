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

import { context, SpanKind } from "@opentelemetry/api";
import {
  A2AStreamCancellation,
  LogSeverity,
  ObservabilitySdk,
  SignalKind,
  TaskTraceContext,
} from "openan-observability-sdk";

const sdk = ObservabilitySdk.start({
  serviceName: "a2a-low-level",
  captureA2aPayloads: false,
});
const observe = sdk.observe();
// sdk and observe expose the same providers. SDK-created telemetry uses the
// "a2at.observability" scope; this third-party tracer uses its own scope name.
const officialTracer = sdk.getTracerProvider().getTracer("official-a2a");

// Enrich and borrow a span created by an external A2A implementation.
const external = officialTracer.startSpan("SendMessage");
if (observe.enrichA2ASpan(external, "SendMessage", { "extension.name": "task-t", "task.type": "diagnosis" })) {
  const borrowed = observe.borrowA2ASpan(external, "SendMessage", { "extension.name": "task-t" });
  borrowed?.attributes({ "task.status": "completed" });
  // Borrowed handles never end the underlying span; the owner ends it.
  borrowed?.end();
}
external.end();

// Mark a synchronous stream cancellation so the SERVER end span is annotated.
const cancelScope = A2AStreamCancellation.makeCurrent("task-t");
const endSpan = officialTracer.startSpan("SendStreamingMessage-end", { kind: SpanKind.SERVER });
endSpan.end();
cancelScope.dispose();

// Persist only the validated W3C trace carrier with a durable task.
// The host owns authentication, task matching, expiry, and idempotency.
const client = observe.trace("SendMessage", SignalKind.CLIENT, { "extension.name": "task-t", "task.type": "diagnosis" });
const saved = TaskTraceContext.capture(client.context);
if (saved) {
  const restored = saved.restore();
  context.with(restored, () => {
    observe.trace("SendMessage", SignalKind.SERVER, { "extension.name": "task-t", "task.type": "diagnosis" }).end();
  });
}
observe.logRecord(LogSeverity.INFO, "low-level example complete", { "example": "low-level-a2a" });
client.end();

console.log(sdk.diagnosticSummary());
console.log(sdk.runtimeStatus(), sdk.exportFailureCounts());
await sdk.flush();
await sdk.close();

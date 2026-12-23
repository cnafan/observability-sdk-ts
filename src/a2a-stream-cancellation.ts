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

import { context, createContextKey, SpanKind, type Context } from "@opentelemetry/api";
import type { ReadableSpan, Span, SpanProcessor } from "@opentelemetry/sdk-trace";
import { SIGNAL_CATALOG } from "./definitions.js";

const CANCEL = createContextKey("openan.a2a.stream.cancel");
const EXTENSION = createContextKey("openan.a2a.stream.extension");

/**
 * Supplies cancellation context to the official A2A server end-span creation.
 * Mark the synchronous cancel call with makeCurrent(); the span processor then
 * annotates a SERVER SendStreamingMessage-end span created inside that scope.
 */
export class A2AStreamCancellation implements SpanProcessor {
  /** Marks a synchronous call to the official stream subscription's cancel method. */
  static makeCurrent(extension?: string): { dispose(): void } {
    let current = context.active().setValue(CANCEL, true);
    const normalized = (extension ?? "").toLowerCase();
    if (SIGNAL_CATALOG.spans.has(normalized)) {
      current = current.setValue(EXTENSION, normalized);
    }
    return context.attach(current);
  }

  onStart(span: Span, parentContext: Context): void {
    if (
      parentContext.getValue(CANCEL) === true &&
      span.kind === SpanKind.SERVER &&
      span.name === "SendStreamingMessage-end"
    ) {
      span.setAttribute("gen_ai.agent.a2a.operation.name", "SendStreamingMessage");
      span.setAttribute("a2a.stream.cancelled", true);
      const extension = parentContext.getValue(EXTENSION);
      if (typeof extension === "string") span.setAttribute("gen_ai.agent.a2at.extension.name", extension);
    }
  }

  onEnd(_span: ReadableSpan): void {}

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

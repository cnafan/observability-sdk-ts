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

import { context, trace, type Context, type TextMapGetter } from "@opentelemetry/api";
import { TraceContextPropagation } from "./propagation.js";

type Carrier = Readonly<Record<string, string | undefined>>;

/**
 * A validated W3C trace carrier for storage alongside a durable task.
 * Only traceparent and tracestate are retained.
 */
export class TaskTraceContext {
  private static readonly GETTER: TextMapGetter<Carrier> = {
    keys(carrier) {
      return Object.keys(carrier);
    },
    get(carrier, key) {
      return carrier[key];
    },
  };

  private constructor(private readonly headersValue: Readonly<Record<string, string>>) {}

  /** Captures only W3C trace headers, not baggage, task data, or authentication headers. */
  static capture(contextValue: Context = context.active()): TaskTraceContext | undefined {
    if (!isContext(contextValue)) throw new TypeError("context is required");
    const carrier: Record<string, string> = {};
    TraceContextPropagation.inject(contextValue, carrier);
    return TaskTraceContext.fromHeaders(carrier);
  }

  /** Validates stored trace headers and ignores all other fields. */
  static fromHeaders(input: Readonly<Record<string, unknown>> | null | undefined): TaskTraceContext | undefined {
    if (input === null || input === undefined || typeof input !== "object" || Array.isArray(input)) {
      throw new TypeError("input is required");
    }
    const carrier: Record<string, string> = {};
    if (Object.hasOwn(input, "traceparent") && typeof input.traceparent === "string") {
      carrier.traceparent = input.traceparent;
    }
    if (Object.hasOwn(input, "tracestate") && typeof input.tracestate === "string") {
      carrier.tracestate = input.tracestate;
    }
    const extracted = TraceContextPropagation.extract(carrier, TaskTraceContext.GETTER);
    const spanContext = trace.getSpan(extracted)?.spanContext();
    if (!spanContext || !trace.isSpanContextValid(spanContext)) return undefined;
    const normalized: Record<string, string> = {};
    TraceContextPropagation.inject(extracted, normalized);
    return new TaskTraceContext(Object.freeze(normalized));
  }

  /** Minimal immutable carrier suitable for the host's task storage. */
  get headers(): Readonly<Record<string, string>> {
    return this.headersValue;
  }

  /** Restores a remote context independently of the current worker context. */
  restore(): Context {
    return TraceContextPropagation.extract(this.headersValue, TaskTraceContext.GETTER);
  }
}

function isContext(value: unknown): value is Context {
  return typeof value === "object" && value !== null &&
    typeof (value as Context).getValue === "function" &&
    typeof (value as Context).setValue === "function" &&
    typeof (value as Context).deleteValue === "function";
}

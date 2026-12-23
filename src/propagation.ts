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

import {
  context,
  ROOT_CONTEXT,
  type Context,
  type TextMapGetter,
  type TextMapSetter,
} from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";

const PROPAGATOR = new W3CTraceContextPropagator();

/** Structural executor accepted by wrapExecutor (Java Executor equivalent). */
export interface TaskExecutor {
  execute(task: () => void): void;
}

/** W3C Trace Context helpers for application transport carriers. */
export class TraceContextPropagation {
  /** Captures the active context for an asynchronous task. */
  static capture(): Context {
    return context.active();
  }

  /** Wraps a task so it runs with the supplied context and restores the previous context. */
  static wrap<Args extends unknown[], Result>(
    contextValue: Context,
    task: (...args: Args) => Result,
  ): (...args: Args) => Result {
    if (!isContext(contextValue)) throw new TypeError("context is required");
    if (typeof task !== "function") throw new TypeError("task is required");
    return (...args: Args): Result => context.with(contextValue, () => task(...args));
  }

  /** Wraps a one-argument callback with the captured task or request context. */
  static wrapConsumer<Value, Result = void>(
    contextValue: Context,
    callback: (value: Value) => Result,
  ): (value: Value) => Result {
    if (!isContext(contextValue)) throw new TypeError("context is required");
    if (typeof callback !== "function") throw new TypeError("callback is required");
    return (value: Value): Result => context.with(contextValue, () => callback(value));
  }

  /** Wraps a two-argument callback with the captured task or request context. */
  static wrapBiConsumer<First, Second, Result = void>(
    contextValue: Context,
    callback: (first: First, second: Second) => Result,
  ): (first: First, second: Second) => Result {
    if (!isContext(contextValue)) throw new TypeError("context is required");
    if (typeof callback !== "function") throw new TypeError("callback is required");
    return (first: First, second: Second): Result =>
      context.with(contextValue, () => callback(first, second));
  }

  /**
   * Wraps an executor, capturing the active context each time execute() is
   * called. Mirrors Java wrap(Executor) submission-time capture semantics.
   */
  static wrapExecutor(executor: TaskExecutor): TaskExecutor {
    if (
      executor === undefined || executor === null ||
      typeof (executor as TaskExecutor).execute !== "function"
    ) {
      throw new TypeError("executor is required");
    }
    return {
      execute(task: () => void): void {
        if (typeof task !== "function") throw new TypeError("task is required");
        const captured = context.active();
        executor.execute(() => {
          context.with(captured, task);
        });
      },
    };
  }

  /** Injects the active context as W3C headers. */
  static inject<Carrier>(carrier: Carrier, setter?: TextMapSetter<Carrier>): Carrier;
  /** Injects a previously captured context as W3C headers. */
  static inject<Carrier>(contextValue: Context, carrier: Carrier, setter?: TextMapSetter<Carrier>): Carrier;
  static inject<Carrier>(
    first: Carrier | Context,
    second?: TextMapSetter<Carrier> | Carrier,
    third?: TextMapSetter<Carrier>,
  ): Carrier {
    if (isContext(first)) {
      if (second === undefined || second === null || typeof second !== "object") {
        throw new TypeError("carrier is required");
      }
      const setter = (third ?? objectSetter) as TextMapSetter<Carrier>;
      if (!isSetter(setter)) throw new TypeError("setter is required");
      PROPAGATOR.inject(first, second as Carrier, setter);
      return second as Carrier;
    }
    if (first === undefined || first === null) throw new TypeError("carrier is required");
    const setter = (second !== undefined && second !== null ? second : objectSetter) as TextMapSetter<Carrier>;
    if (!isSetter(setter)) throw new TypeError("setter is required");
    PROPAGATOR.inject(context.active(), first as Carrier, setter);
    return first as Carrier;
  }

  /**
   * Extracts a remote context from a carrier without inheriting an unrelated
   * worker context. Returns ROOT_CONTEXT when no valid W3C headers are present.
   */
  static extract<Carrier>(
    carrier: Carrier,
    getter: TextMapGetter<Carrier> = objectGetter as TextMapGetter<Carrier>,
  ): Context {
    if (carrier === undefined || carrier === null) throw new TypeError("carrier is required");
    if (!isGetter(getter)) throw new TypeError("getter is required");
    return PROPAGATOR.extract(ROOT_CONTEXT, carrier, getter);
  }

  /** Runs a synchronous or asynchronous callback with the extracted remote context. */
  static runWithExtracted<Carrier, Result>(
    carrier: Carrier,
    callback: () => Result,
    getter: TextMapGetter<Carrier> = objectGetter as TextMapGetter<Carrier>,
  ): Result {
    if (typeof callback !== "function") throw new TypeError("callback is required");
    return context.with(this.extract(carrier, getter), callback);
  }

  /**
   * Extracts W3C headers from the current active context and makes the result
   * current until dispose() is called. Prefer runWithExtracted for async work.
   */
  static extractToCurrent<Carrier>(
    carrier: Carrier,
    getter: TextMapGetter<Carrier> = objectGetter as TextMapGetter<Carrier>,
  ): { dispose(): void } {
    if (carrier === undefined || carrier === null) throw new TypeError("carrier is required");
    if (!isGetter(getter)) throw new TypeError("getter is required");
    return context.attach(PROPAGATOR.extract(context.active(), carrier, getter));
  }
}

function isSetter(value: unknown): value is TextMapSetter<unknown> {
  return typeof value === "object" && value !== null && typeof (value as TextMapSetter<unknown>).set === "function";
}

function isGetter(value: unknown): value is TextMapGetter<unknown> {
  return typeof value === "object" && value !== null &&
    typeof (value as TextMapGetter<unknown>).get === "function" &&
    typeof (value as TextMapGetter<unknown>).keys === "function";
}

function isContext(value: unknown): value is Context {
  return typeof value === "object" && value !== null &&
    typeof (value as Context).getValue === "function" &&
    typeof (value as Context).setValue === "function" &&
    typeof (value as Context).deleteValue === "function";
}

const objectSetter: TextMapSetter<Record<string, string>> = {
  set(carrier, key, value) {
    carrier[key] = value;
  },
};

const objectGetter: TextMapGetter<Readonly<Record<string, string | string[] | undefined>>> = {
  keys(carrier) {
    return Object.keys(carrier);
  },
  get(carrier, key) {
    return carrier[key];
  },
};

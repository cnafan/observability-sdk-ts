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

/** Fixed diagnostic reasons; no caller-provided names or values are included. */
export type ValidationReason =
  | "UNKNOWN_SIGNAL"
  | "INVALID_KIND"
  | "INVALID_ATTRIBUTE"
  | "INVALID_TYPE"
  | "INVALID_VALUE"
  | "MISSING_REQUIRED_ATTRIBUTE"
  | "INVALID_EXTENSION"
  | "INVALID_ARGUMENT"
  | "INTERNAL_ERROR";

/** Internal validation failure; not part of the supported public API. */
export class ValidationFailure extends Error {
  constructor(readonly reason: ValidationReason) {
    super(reason);
    this.name = "ValidationFailure";
  }
}

/** Maps any thrown value to a fixed, value-free diagnostic reason. */
export function rejectionReason(error: unknown): ValidationReason {
  return error instanceof ValidationFailure ? error.reason : "INTERNAL_ERROR";
}

/** Writes only a fixed reason to the diagnostic channel. */
export function warnRejected(signal: string, error: unknown): void {
  console.warn(`Observation ${signal} rejected reason=${rejectionReason(error)}`);
}

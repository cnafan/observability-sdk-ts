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
import { createServer } from "node:http";
import test from "node:test";
import { ObservabilitySdk } from "../dist/index.js";

const SIGNAL_PATHS = ["/v1/traces", "/v1/metrics", "/v1/logs"];

async function startCollector() {
  const requests = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      requests.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks),
      });
      response.writeHead(200, { "content-type": "application/x-protobuf" });
      response.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    requests,
    port: address.port,
    close() {
      return new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections?.();
      });
    },
  };
}

async function waitFor(predicate, timeoutMillis = 3000) {
  const deadline = Date.now() + timeoutMillis;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("condition was not reached in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test("HTTP/protobuf exporters POST signals to OTLP paths with custom headers", async (t) => {
  const collector = await startCollector();
  t.after(() => collector.close());
  const sdk = ObservabilitySdk.start({
    endpoint: `http://127.0.0.1:${collector.port}`,
    protocol: "http/protobuf",
    serviceName: "http-exporter-test",
    metricIntervalMillis: 3_600_000,
    exportTimeoutMillis: 2000,
    headers: { "X-Custom-Header": "custom-value", Authorization: "Bearer synthetic-token" },
    spanBatch: { scheduleDelayMillis: 3_600_000, exportTimeoutMillis: 2000 },
    logBatch: { scheduleDelayMillis: 3_600_000, exportTimeoutMillis: 2000 },
  });
  t.after(() => sdk.close());
  const observe = sdk.observe();
  const task = { "extension.name": "task-t", "task.type": "diagnosis" };
  observe.trace("SendMessage", "CLIENT", { "operation.name": "SendMessage" }).end();
  observe.log("message", "INFO", "completed", task);
  observe.metric("task.count", 1, { "task.type": "diagnosis" });
  assert.equal(await sdk.flush(5000), true);
  await waitFor(() => SIGNAL_PATHS.every((path) => collector.requests.some((request) => request.url === path)));

  for (const path of SIGNAL_PATHS) {
    const request = collector.requests.find((candidate) => candidate.url === path);
    assert.ok(request, path);
    assert.equal(request.method, "POST");
    assert.equal(request.headers["x-custom-header"], "custom-value");
    assert.equal(request.headers.authorization, "Bearer synthetic-token");
    assert.match(String(request.headers["content-type"]), /application\/x-protobuf/);
    assert.ok(request.body.length > 0);
  }
});

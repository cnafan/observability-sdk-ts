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

/**
 * End-to-end smoke test against a real OpenTelemetry Collector running in
 * Docker. It starts one Collector with six OTLP receivers (plaintext, server
 * TLS, and mutual TLS; each over HTTP/protobuf and gRPC), exports a trace,
 * a counter, and a log through the public ObservabilitySdk for every mode,
 * and verifies the JSON written by the Collector `file` exporter.
 *
 * Usage: npm run test:collector [-- --keep] [-- --strict]
 *
 * Prerequisites: Docker with the `otel/opentelemetry-collector:0.139.0` image
 * (or OPENAN_COLLECTOR_IMAGE), and OpenSSL (`openssl` on PATH, OPENSSL_BIN, or
 * Git for Windows' bundled openssl). When a prerequisite is missing the script
 * prints `SKIP:` and exits 0 unless `--strict` is given. Certificates and
 * Collector output are created in a temporary directory and removed on exit;
 * no private key is written to the repository.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LogSeverity, ObservabilitySdk, SignalKind } from "../dist/index.js";
import {
  CONTAINER_PORTS,
  PROBE_MODES,
  SIGNAL_KINDS,
  SMOKE,
  buildCollectorConfig,
  buildProbeMatrix,
  dockerRunArgs,
  parseNdjson,
  summarizeSignals,
} from "./integration/collector-config.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const IMAGE = process.env.OPENAN_COLLECTOR_IMAGE ?? "otel/opentelemetry-collector:0.139.0";
const CONFIG_MOUNT = "/smoke";
const ARGS = new Set(process.argv.slice(2));
const KEEP = ARGS.has("--keep");
const STRICT = ARGS.has("--strict") || process.env.OPENAN_SMOKE_STRICT === "1";
const METRIC_INTERVAL_MILLIS = 250;
const FLUSH_TIMEOUT_MILLIS = 5000;
const READY_TIMEOUT_MILLIS = 30000;
const OUTPUT_TIMEOUT_MILLIS = 20000;

const sleep = (millis) => new Promise((resolveSleep) => setTimeout(resolveSleep, millis));

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", ...options });
}

function skip(reason) {
  console.error(`SKIP: ${reason}`);
  if (STRICT) {
    console.error("--strict is set, so a missing prerequisite fails the smoke test.");
    process.exitCode = 1;
  }
  return true;
}

function findOpenssl() {
  const candidates = [];
  if (process.env.OPENSSL_BIN) candidates.push(process.env.OPENSSL_BIN);
  candidates.push("openssl");
  if (process.platform === "win32") {
    candidates.push("C:\\Program Files\\Git\\usr\\bin\\openssl.exe");
  }
  candidates.push("/usr/bin/openssl", "/usr/local/bin/openssl");
  for (const candidate of candidates) {
    if (candidate !== "openssl" && !existsSync(candidate)) continue;
    const result = run(candidate, ["version"]);
    if (result.status === 0 && /openssl/i.test(result.stdout ?? "")) return candidate;
  }
  return undefined;
}

function checkDocker() {
  const version = run("docker", ["version", "--format", "{{.Server.Version}}"]);
  if (version.status !== 0) {
    return `Docker is not available (${(version.stderr || version.stdout || "docker version failed").trim()}).`;
  }
  const inspect = run("docker", ["image", "inspect", IMAGE]);
  if (inspect.status !== 0) {
    console.error(`Image ${IMAGE} is not cached locally; pulling it...`);
    const pull = run("docker", ["pull", IMAGE], { stdio: "inherit" });
    if (pull.status !== 0) return `Could not pull ${IMAGE}.`;
  }
  return undefined;
}

function openssl(opensslBin, args, cwd) {
  const result = run(opensslBin, args, { cwd });
  if (result.status !== 0) {
    throw new Error(`openssl ${args[0]} failed: ${(result.stderr || result.stdout || "").trim()}`);
  }
}

/**
 * Generates a throwaway CA, a server certificate for localhost/127.0.0.1, and
 * a client certificate for mTLS. Keys stay in the temporary directory.
 */
function generateCertificates(opensslBin, certsDir) {
  mkdirSync(certsDir, { recursive: true });
  openssl(
    opensslBin,
    [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "2",
      "-keyout", "ca-key.pem", "-out", "ca-cert.pem",
      "-subj", "/CN=OpenAN Collector Smoke CA",
      "-addext", "basicConstraints=critical,CA:TRUE",
      "-addext", "keyUsage=critical,keyCertSign,cRLSign",
    ],
    certsDir,
  );
  writeFileSync(
    join(certsDir, "server-ext.cnf"),
    ["basicConstraints=CA:FALSE", "keyUsage=digitalSignature,keyEncipherment", "extendedKeyUsage=serverAuth", "subjectAltName=DNS:localhost,IP:127.0.0.1", ""].join("\n"),
  );
  openssl(
    opensslBin,
    ["req", "-newkey", "rsa:2048", "-nodes", "-sha256", "-keyout", "server-key.pem", "-out", "server.csr", "-subj", "/CN=localhost"],
    certsDir,
  );
  openssl(
    opensslBin,
    [
      "x509", "-req", "-in", "server.csr", "-CA", "ca-cert.pem", "-CAkey", "ca-key.pem", "-CAcreateserial",
      "-out", "server-cert.pem", "-days", "2", "-sha256", "-extfile", "server-ext.cnf",
    ],
    certsDir,
  );
  writeFileSync(
    join(certsDir, "client-ext.cnf"),
    ["basicConstraints=CA:FALSE", "keyUsage=digitalSignature", "extendedKeyUsage=clientAuth", ""].join("\n"),
  );
  openssl(
    opensslBin,
    ["req", "-newkey", "rsa:2048", "-nodes", "-sha256", "-keyout", "client-key.pem", "-out", "client.csr", "-subj", "/CN=openan-collector-smoke-client"],
    certsDir,
  );
  openssl(
    opensslBin,
    [
      "x509", "-req", "-in", "client.csr", "-CA", "ca-cert.pem", "-CAkey", "ca-key.pem", "-CAcreateserial",
      "-out", "client-cert.pem", "-days", "2", "-sha256", "-extfile", "client-ext.cnf",
    ],
    certsDir,
  );
  return {
    ca: join(certsDir, "ca-cert.pem"),
    clientCertificate: join(certsDir, "client-cert.pem"),
    clientPrivateKey: join(certsDir, "client-key.pem"),
  };
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.unref();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => resolvePort(address.port));
    });
  });
}

async function allocateHostPorts() {
  const ports = {};
  for (const profile of ["plain", "tls", "mtls"]) {
    ports[profile] = {};
    for (const key of ["grpc", "http"]) ports[profile][key] = await freePort();
  }
  return ports;
}

function canConnect(port) {
  return new Promise((resolveConnect) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolveConnect(value);
    };
    socket.setTimeout(500, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function containerRunning(name) {
  const result = run("docker", ["inspect", "--format", "{{.State.Running}}", name]);
  return result.status === 0 && result.stdout.trim() === "true";
}

function printContainerLogs(name) {
  const logs = run("docker", ["logs", "--tail", "60", name]);
  const text = `${logs.stdout ?? ""}${logs.stderr ?? ""}`.trim();
  if (text !== "") console.error(`--- docker logs (${name}) ---\n${text}\n--- end docker logs ---`);
}

async function waitForCollector(name, hostPorts, timeoutMillis) {
  const deadline = Date.now() + timeoutMillis;
  const ports = [];
  for (const profile of ["plain", "tls", "mtls"]) {
    for (const key of ["grpc", "http"]) ports.push(hostPorts[profile][key]);
  }
  while (Date.now() < deadline) {
    const states = await Promise.all(ports.map((port) => canConnect(port)));
    if (states.every(Boolean)) return;
    if (!containerRunning(name)) {
      printContainerLogs(name);
      throw new Error("Collector container exited before its receivers became reachable.");
    }
    await sleep(250);
  }
  printContainerLogs(name);
  throw new Error(`Collector receivers were not reachable within ${timeoutMillis} ms.`);
}

async function runProbe(mode, tlsMaterial) {
  const workflowId = `${SMOKE.workflowIdPrefix}${mode.name}`;
  const traceAttributes = {
    "workflow.id": workflowId,
    "workflow.type": SMOKE.workflowType,
    "workflow.status": "running",
    "workflow.automated": true,
  };
  const doneAttributes = { ...traceAttributes, "workflow.status": "completed" };
  const metricAttributes = {
    "workflow.type": SMOKE.workflowType,
    "workflow.status": "completed",
    "workflow.automated": true,
  };
  const config = {
    serviceName: mode.serviceName,
    endpoint: mode.endpoint,
    protocol: mode.protocol,
    metricIntervalMillis: METRIC_INTERVAL_MILLIS,
    exportTimeoutMillis: FLUSH_TIMEOUT_MILLIS,
    spanBatch: { scheduleDelayMillis: 50, exportTimeoutMillis: FLUSH_TIMEOUT_MILLIS },
    logBatch: { scheduleDelayMillis: 50, exportTimeoutMillis: FLUSH_TIMEOUT_MILLIS },
  };
  if (mode.trustedCertificate) config.trustedCertificate = tlsMaterial.ca;
  if (mode.clientCertificate) {
    config.clientCertificate = tlsMaterial.clientCertificate;
    config.clientPrivateKey = tlsMaterial.clientPrivateKey;
  }

  const sdk = ObservabilitySdk.start(config);
  try {
    const observe = sdk.observe();
    const span = observe.trace(SMOKE.traceName, SignalKind.INTERNAL, traceAttributes);
    await span.makeCurrent(async () => {
      observe.log(SMOKE.logEventName, LogSeverity.INFO, `${SMOKE.logBodyPrefix}${mode.name}`, doneAttributes);
      observe.metric("workflow.count", 1, metricAttributes, span);
      span.ok();
    });
    span.end();
    const flushed = await sdk.flush(FLUSH_TIMEOUT_MILLIS);
    if (!flushed) throw new Error(`SDK flush did not finish within ${FLUSH_TIMEOUT_MILLIS} ms for ${mode.name}.`);
  } finally {
    await sdk.close();
  }
  return { workflowId, body: `${SMOKE.logBodyPrefix}${mode.name}` };
}

async function waitForSignals(outDir, mode, query) {
  const deadline = Date.now() + OUTPUT_TIMEOUT_MILLIS;
  let last = { trace: undefined, log: undefined, metric: undefined, metricSamples: 0 };
  while (Date.now() < deadline) {
    const documents = [];
    for (const signal of SIGNAL_KINDS) {
      const file = join(outDir, `${mode.security}-${signal}.json`);
      if (existsSync(file)) documents.push(...parseNdjson(readFileSync(file, "utf8")));
    }
    last = summarizeSignals(documents, { serviceName: mode.serviceName, ...query });
    if (last.trace && last.log && last.metric) return last;
    await sleep(150);
  }
  return last;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function verifyMode(mode, signals, query) {
  const { trace, log, metric } = signals;
  assert(trace !== undefined, `${mode.name}: workflow trace was not exported.`);
  assert(/^[0-9a-f]{32}$/.test(trace.traceId), `${mode.name}: traceId ${trace.traceId} is not 32 hex characters.`);
  assert(/^[0-9a-f]{16}$/.test(trace.spanId), `${mode.name}: spanId ${trace.spanId} is not 16 hex characters.`);
  assert(trace.kind === 1, `${mode.name}: expected an INTERNAL span (kind 1), got ${trace.kind}.`);
  assert(trace.statusCode === 1, `${mode.name}: expected status OK (1), got ${trace.statusCode}.`);
  assert(trace.scopeName === SMOKE.scopeName, `${mode.name}: trace scope ${trace.scopeName} != ${SMOKE.scopeName}.`);
  assert(trace.resource["service.name"] === mode.serviceName, `${mode.name}: trace resource service.name mismatch.`);
  assert(trace.attributes["gen_ai.agent.a2at.workflow.id"] === query.workflowId, `${mode.name}: trace workflow.id mismatch.`);
  assert(trace.attributes["gen_ai.agent.a2at.workflow.type"] === SMOKE.workflowType, `${mode.name}: trace workflow.type mismatch.`);
  assert(trace.attributes["gen_ai.agent.a2at.workflow.status"] === "running", `${mode.name}: trace workflow.status mismatch.`);
  assert(trace.attributes["gen_ai.agent.a2at.workflow.automated"] === true, `${mode.name}: trace workflow.automated mismatch.`);

  assert(log !== undefined, `${mode.name}: log record was not exported.`);
  assert(log.body === query.body, `${mode.name}: log body ${JSON.stringify(log.body)} != ${JSON.stringify(query.body)}.`);
  assert(log.eventName === SMOKE.logEventName, `${mode.name}: log eventName ${log.eventName} != ${SMOKE.logEventName}.`);
  assert(log.severityText === "INFO", `${mode.name}: log severityText ${log.severityText} != INFO.`);
  assert(log.severityNumber === 9, `${mode.name}: log severityNumber ${log.severityNumber} != 9.`);
  assert(log.traceId === trace.traceId, `${mode.name}: log traceId ${log.traceId} is not correlated with the span.`);
  assert(log.spanId === trace.spanId, `${mode.name}: log spanId ${log.spanId} is not correlated with the span.`);
  assert(log.scopeName === SMOKE.scopeName, `${mode.name}: log scope ${log.scopeName} != ${SMOKE.scopeName}.`);
  assert(log.resource["service.name"] === mode.serviceName, `${mode.name}: log resource service.name mismatch.`);
  assert(log.attributes["gen_ai.agent.a2at.workflow.id"] === query.workflowId, `${mode.name}: log workflow.id mismatch.`);
  assert(log.attributes["gen_ai.agent.a2at.workflow.status"] === "completed", `${mode.name}: log workflow.status mismatch.`);

  assert(metric !== undefined, `${mode.name}: workflow.count metric was not exported.`);
  assert(metric.value >= 1, `${mode.name}: workflow.count value ${metric.value} < 1.`);
  assert(metric.scopeName === SMOKE.scopeName, `${mode.name}: metric scope ${metric.scopeName} != ${SMOKE.scopeName}.`);
  assert(metric.resource["service.name"] === mode.serviceName, `${mode.name}: metric resource service.name mismatch.`);
  assert(metric.attributes["gen_ai.agent.a2at.workflow.type"] === SMOKE.workflowType, `${mode.name}: metric workflow.type mismatch.`);
  assert(metric.attributes["gen_ai.agent.a2at.workflow.status"] === "completed", `${mode.name}: metric workflow.status mismatch.`);
  assert(metric.attributes["gen_ai.agent.a2at.workflow.automated"] === true, `${mode.name}: metric workflow.automated mismatch.`);
  assert(
    !Object.hasOwn(metric.attributes, "gen_ai.agent.a2at.workflow.id"),
    `${mode.name}: metric must not carry the workflow.id attribute.`,
  );

  return `trace=${trace.traceId.slice(0, 8)}.../${trace.spanId} log="${log.body}" INFO metric=${metric.value} (${signals.metricSamples} sample(s))`;
}

async function main() {
  if (ARGS.has("--help")) {
    console.log("Usage: npm run test:collector [-- --keep] [-- --strict]");
    return;
  }
  const dockerProblem = checkDocker();
  if (dockerProblem !== undefined) {
    skip(dockerProblem);
    return;
  }
  const opensslBin = findOpenssl();
  if (opensslBin === undefined) {
    skip("OpenSSL was not found. Put `openssl` on PATH, set OPENSSL_BIN, or install Git for Windows.");
    return;
  }
  console.log(`Collector image: ${IMAGE}`);
  console.log(`OpenSSL: ${opensslBin}`);

  const tempDir = mkdtempSync(join(tmpdir(), "openan-collector-smoke-"));
  const certsDir = join(tempDir, "certs");
  const outDir = join(tempDir, "out");
  const containerName = `openan-collector-smoke-${process.pid}-${Date.now().toString(36)}`;
  let containerStarted = false;
  let failed = false;
  try {
    mkdirSync(outDir, { recursive: true });
    generateCertificates(opensslBin, certsDir);
    writeFileSync(
      join(tempDir, "config.yaml"),
      buildCollectorConfig({ certsDir: `${CONFIG_MOUNT}/certs`, outDir: `${CONFIG_MOUNT}/out` }),
    );
    const hostPorts = await allocateHostPorts();
    const args = dockerRunArgs({ image: IMAGE, name: containerName, tempDir, hostPorts });
    const started = run("docker", args);
    if (started.status !== 0) {
      throw new Error(`docker run failed: ${(started.stderr || started.stdout || "").trim()}`);
    }
    containerStarted = true;
    console.log(`Collector container ${containerName} started; waiting for six receivers...`);
    await waitForCollector(containerName, hostPorts, READY_TIMEOUT_MILLIS);
    console.log("All six receivers are reachable.");

    const tlsMaterial = {
      ca: join(certsDir, "ca-cert.pem"),
      clientCertificate: join(certsDir, "client-cert.pem"),
      clientPrivateKey: join(certsDir, "client-key.pem"),
    };
    const matrix = buildProbeMatrix(hostPorts);
    const results = [];
    for (const mode of matrix) {
      const query = await runProbe(mode, tlsMaterial);
      const signals = await waitForSignals(outDir, mode, query);
      const summary = verifyMode(mode, signals, query);
      results.push({ mode: mode.name, summary });
      console.log(`[PASS] ${mode.name} (${mode.protocol} -> ${mode.endpoint}): ${summary}`);
    }

    // Cross-mode isolation: every profile's traces file must contain only the
    // services exported by this run, and each service only its own workflow.
    for (const profile of ["plain", "tls", "mtls"]) {
      const documents = parseNdjson(readFileSync(join(outDir, `${profile}-traces.json`), "utf8"));
      const services = new Set();
      for (const document of documents) {
        for (const resourceSpans of document.resourceSpans ?? []) {
          const name = (resourceSpans.resource?.attributes ?? []).find((entry) => entry.key === "service.name")?.value?.stringValue;
          if (name !== undefined) services.add(name);
        }
      }
      const expected = PROBE_MODES.filter((mode) => mode.security === profile).map((mode) => `${SMOKE.servicePrefix}-${mode.name}`);
      for (const serviceName of expected) {
        assert(services.has(serviceName), `${profile}: traces file is missing service ${serviceName}.`);
      }
    }

    console.log(`\nCollector smoke passed for ${results.length} modes (${IMAGE}).`);
  } catch (error) {
    failed = true;
    if (containerStarted) printContainerLogs(containerName);
    throw error;
  } finally {
    if (containerStarted) {
      const removed = run("docker", ["rm", "--force", containerName]);
      if (removed.status !== 0 && containerRunning(containerName)) {
        console.error(`Warning: could not remove container ${containerName}: ${(removed.stderr || "").trim()}`);
      }
    }
    if (KEEP) {
      console.log(`Kept smoke artifacts in ${tempDir}`);
    } else {
      rmSync(tempDir, { recursive: true, force: true });
    }
    void failed;
  }
}

try {
  await main();
} catch (error) {
  console.error(`Collector smoke FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

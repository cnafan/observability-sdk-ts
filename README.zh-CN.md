# OpenAN TypeScript 可观测性 SDK

[English](README.md) | 简体中文

OpenAN TypeScript 可观测性 SDK 用于记录 A2A/A2A-T、Workflow 和 Agent 的 Trace、Metric 与 Log。SDK 会校验信号名称和属性，将其映射为 OpenTelemetry 数据，并通过 OTLP 导出到 OpenTelemetry Collector。

## 对齐范围与模块边界

本包以 Java 核心 SDK v1.0.0（`observability-sdk-java/observability-sdk`，含随包发布的 `observability/zh/*.yaml` 信号定义）为行为基线：

- [src/config](src/config) 下的三个 YAML 文件与 Java v1.0.0 中文资源逐字节一致（`a2at.yaml`、`agent.yaml`、`workflow.yaml`，版本 `1.0.0`）。
- 属性校验与转换、脱敏、A2A 载荷策略、诊断 reason、Metric 维度、配置解析、实例标识、运行时生命周期、Histogram View 与 Exporter 替换均对齐 Java 核心行为。
- **不移植** Java 专用适配模块（`observability-sdk-a2a-java` 和 `observability-sdk-log4j2`）。核心中面向外部 OpenTelemetry/A2A 实现的可移植能力通过 `enrichA2ASpan`、`borrowA2ASpan`、`A2AStreamCancellation` 与低层 Provider getter 提供。

## 信号范围

| 类别 | Traces | Metrics | Logs |
|---|---|---|---|
| A2A / A2A-T | A2A 消息、任务、流式与订阅 Span；Task-T、Negotiation-T、Notification-T、Authorization-T | A2A 操作/流式指标及七项 A2A-T 指标（task、negotiation、notification、authorization） | A2A-T 消息事件 |
| Workflow | Workflow 和 Step Span | Workflow 时长/计数与 Step 时长/计数 | Workflow 和 Step 事件 |
| Agent | Agent Substep Span | Substep 时长/计数与 Token 用量计数 | `agent.lcm` 与 Substep 事件 |

随包目录包含 65 个属性、17 个 Metric、5 个 Log 名称和 16 个 A2A Trace 名称。信号定义位于 [src/config](src/config)，三份配置版本均为 `1.0.0`。

**所有时长 Metric 的单位均为秒**（YAML `unit: s`）：`gen_ai.client.operation.duration`、`gen_ai.agent.a2a.streaming.duration`、`task.duration`、`authorization.duration`、`workflow.duration`、`step.duration` 和 `substep.duration`。例如 42 秒的任务写入 `42`，而不是 `42000`。TypeScript 配置 API 中的时长（`metricIntervalMillis`、`exportTimeoutMillis`、批处理字段）仍使用毫秒。

## 环境与安装

- Node.js 22.15 或更高版本
- OTLP Collector：gRPC 端口 4317，HTTP/protobuf 端口 4318

<pre><code>npm install openan-observability-sdk</code></pre>

## 快速开始

<pre><code>import { LogSeverity, ObservabilitySdk, SignalKind } from "openan-observability-sdk";

const sdk = ObservabilitySdk.start({
  serviceName: "diagnosis-agent",
  endpoint: "http://localhost:4317",
  protocol: "grpc",
});

const observe = sdk.observe();
const task = { "extension.name": "task-t", "task.type": "diagnosis" };

const span = observe.trace("SendMessage", SignalKind.CLIENT, task);
await span.makeCurrent(async () =&gt; {
  observe.log("message", LogSeverity.INFO, "诊断完成", task, { span });
  const result = { "task.type": "diagnosis", "task.status": "completed" };
  // 时长 Metric 使用秒。
  observe.metric("task.duration", 42, result, span);
  observe.metric("task.count", 1, result, span);
  span.ok();
});
span.end();

if (!(await sdk.flush())) {
  throw new Error("OTLP flush failed or timed out");
}
await sdk.close();</code></pre>

`ObservationSpan.makeCurrent(callback)` 会在 OpenTelemetry 当前上下文中执行同步或异步任务。`ObservationSpan.error()` 仅把 Span 标记为失败；`ObservationSpan.error(error)` 会把 Span 标记为失败，并添加名为 `exception` 的事件，事件仅包含 `exception.type` 与清理后的 `exception.message`，不调用 `recordException`，也不导出堆栈。开启脱敏时消息会被脱敏。

`observe.metric` 的第四个可选参数既可以是 `ObservationSpan`，也可以是选项对象（`{ span }` 或 `{ context }`）。上下文会传给 OpenTelemetry JS Metrics API 供 exemplar 采样，但**当前 OpenTelemetry JS Metrics SDK 并不导出 exemplars**。这是 JS SDK 的限制，与 Java 行为无关。

## 流式与订阅 Span

`SendStreamingMessage-event`、`SendStreamingMessage-end`、`SubscribeToTask-event` 和 `SubscribeToTask-end` 都是普通 Span：

- 传入显式 parent（`observe.trace(name, kind, attributes, parent)`）时，它们是该 Span 的子 Span。
- 否则使用当前 active context 作为 parent。
- 没有有效上下文时自然成为根 Span。
- 不会强制使用 `ROOT_CONTEXT`，也不会添加指向调用方的 Span Link。

扩展选择严格对齐 Java `Definitions.span`：

| Span | `extension.name` | 属性 |
|---|---|---|
| `SendMessage`、`SendStreamingMessage` | 可选 | A2A Span 属性与所选扩展属性合并 |
| `SendStreamingMessage-event`、`SendStreamingMessage-end`、`SendPushNotification` | 可选 | 基础属性集仅额外允许 `extension.name`；不允许扩展的其他属性 |
| `SubscribeToTask-event`、`SubscribeToTask-end`、`SubscribeToTask` 及其他 A2A 名称 | 不支持 | 基础属性集 |

事件 Span（`SendStreamingMessage-event`、`SubscribeToTask-event`）使用 `stream_event_attributes` 属性集，其中包含 `streaming-event`、任务状态与 Artifact 字段。不带扩展的 `-end` Span 使用通用 A2A Span 属性集。`GetExtendedAgentCard` 与 `SendPushNotification` 仅支持 CLIENT；其余列表操作接受 CLIENT 或 SERVER，`-event`/`-end` 两者均接受。

## Workflow 与 Agent 信号

<pre><code>import { LogSeverity, ObservabilitySdk, SignalKind } from "openan-observability-sdk";

const sdk = ObservabilitySdk.start();
const observe = sdk.observe();
const workflow = {
  "workflow.id": "wf-001",
  "workflow.type": "fault-diagnosis",
  "workflow.status": "running",
  "workflow.automated": false,
};
const span = observe.trace("workflow", SignalKind.INTERNAL, workflow);
await span.makeCurrent(async () =&gt; {
  observe.metric("workflow.duration", 42, {
    "workflow.type": "fault-diagnosis",
    "workflow.status": "completed",
  }, span);
  observe.metric("workflow.count", 1, {
    "workflow.type": "fault-diagnosis",
    "workflow.status": "completed",
    "workflow.automated": false,
  }, span);
  observe.log("workflow", LogSeverity.INFO, "workflow completed", {
    ...workflow,
    "workflow.status": "completed",
  }, { span });
  span.ok();
});
span.end();
await sdk.close();</code></pre>

1.0.0 新增布尔自动化属性：`workflow.automated`（Workflow Trace/Log/Metric）、`workflow.step.automated`（仅 Step Trace/Log）与 `substep.automated`（仅 Substep Trace/Log）。`agent.lcm` 日志记录 Agent 生命周期事件（`gen_ai.agent.name`、`agent.role`、`agent.skills`、`agent.state`）。扩展也允许在 Trace 与 Log 上记录终态字段：`task.status`、`notification.result` 和 `authorization.result`。Authorization 指标为 `authorization.count` 与 `authorization.duration`，两者都要求 `authorization.stage`；旧的 preauthorize/execute 指标已移除。

## 低层 A2A 集成

面向自行管理 Span 的外部 A2A 实现：

- `observe.enrichA2ASpan(span, name, attributes): boolean` 按与 Java 相同的 Span 规则校验属性并写入已有的 recording A2A Span；不创建也不结束 Span，不强制必填字段。SDK 被禁用、Span 非 recording、名称不是 A2A 名称或属性被拒绝时返回 `false`。
- `observe.borrowA2ASpan(span, name, attributes): ObservationSpan | undefined` 为已有 recording A2A Span 返回句柄。关闭句柄永远不会结束底层 Span。其 `context` 包含被借用的 Span，`attributes()` 更新使用选定的属性定义。Span 生命周期由所有者控制；所有者结束后写入的属性无法导出。
- `A2AStreamCancellation.makeCurrent(extension?)` 标记同步流取消作用域。作用域内启动的 `SERVER` 类型 `SendStreamingMessage-end` Span 会写入 `gen_ai.agent.a2a.operation.name=SendStreamingMessage`、`a2a.stream.cancelled=true`，已知扩展还会写入 `gen_ai.agent.a2at.extension.name`。`ObservabilitySdk` 会自动注册该处理器。
- `sdk.getTracerProvider()`、`sdk.getMeterProvider()`、`sdk.getLoggerProvider()` 暴露 SDK 自有的 Provider 供第三方埋点使用。第三方埋点自行控制启停与生命周期。

示例见 [examples/low_level_a2a.ts](examples/low_level_a2a.ts)。

## Trace 上下文传播

`TraceContextPropagation` 提供 W3C Trace Context 工具：

- `inject(carrier, setter?)` 注入当前上下文；`inject(context, carrier, setter?)` 注入已捕获的上下文。
- `extract(carrier, getter?)` 从 `ROOT_CONTEXT` 提取，不继承无关的工作线程上下文；没有有效 Header 时返回 `ROOT_CONTEXT`。
- `extractToCurrent(carrier, getter?)` 从当前 active context 提取，并 attach 到返回作用域释放为止。
- `runWithExtracted(carrier, callback, getter?)` 在从 root 提取的上下文中执行回调。
- `capture()` 返回 active context；`wrap(context, task)` 返回一个在指定上下文中执行任务并在结束后恢复原上下文的函数。

`TaskTraceContext` 只为持久化任务保存 `traceparent` 与 `tracestate`：

<pre><code>import { TaskTraceContext } from "openan-observability-sdk";

const saved = TaskTraceContext.capture(span.context); // 省略参数则使用 active context
if (saved) {
  // saved.headers 是仅包含 W3C Trace Header 的冻结 map
  const restored = saved.restore(); // 独立于工作线程上下文的远端上下文
  // 例如通过 context.with(restored, ...) 执行下游工作
}</code></pre>

`TaskTraceContext.fromHeaders(headers)` 会校验存储的 Header，忽略其他字段（baggage、authorization、任务数据），没有有效 Span 上下文时返回 `undefined`。

## OTLP 配置

TypeScript 配置 API 中的时长单位为毫秒。显式 `SdkConfig` 选项优先于环境变量。

| 字段 | 环境变量 | 默认值 |
|---|---|---|
| `endpoint` | `OTEL_EXPORTER_OTLP_ENDPOINT` | gRPC：`http://localhost:4317`；HTTP/protobuf：`http://localhost:4318` |
| `protocol` | `OTEL_EXPORTER_OTLP_PROTOCOL` | `grpc`，也支持 `http/protobuf` |
| `serviceName` | `OTEL_SERVICE_NAME` | `unknown_service` |
| `metricIntervalMillis` | `OTEL_METRIC_EXPORT_INTERVAL` | `60000` |
| `exportTimeoutMillis` | `OTEL_EXPORTER_OTLP_TIMEOUT` | `10000`；`0` 表示不设置 Exporter 截止时间 |
| `headers` | `OTEL_EXPORTER_OTLP_HEADERS` | 无请求 Header |
| `trustedCertificate` | `OTEL_EXPORTER_OTLP_CERTIFICATE` | 系统信任库 |
| `clientCertificate` + `clientPrivateKey` | — | 无 |
| `enabled` | — | `true` |
| `histogramAggregation` | `OTEL_EXPORTER_OTLP_METRICS_DEFAULT_HISTOGRAM_AGGREGATION` | `explicit_bucket_histogram`；也支持 `base2_exponential_bucket_histogram` |
| `captureA2aPayloads` | — | `true` |
| `redactSensitiveData` | — | `false` |
| `spanBatch` | — | 队列 2048、批次 512、延迟 5000 毫秒、导出超时 30000 毫秒 |
| `logBatch` | — | 队列 2048、批次 512、延迟 1000 毫秒、导出超时 30000 毫秒 |

`metricIntervalMillis` 必须是正的安全整数（`>= 1`）。`exportTimeoutMillis`、批处理 `scheduleDelayMillis` 和批处理 `exportTimeoutMillis` 允许为 `0`（非负）。HTTP/protobuf 请提供 Collector 基础 URL，SDK 会补上 `/v1/traces`、`/v1/metrics` 和 `/v1/logs`。双向 TLS 需要同时设置客户端证书和私钥。自定义信任证书或客户端证书要求使用 HTTPS。

环境变量中的 Header 值按 Java `URLDecoder` 语义解码：`%XX` 解码，`+` 解码为空格。直接传给 `SdkConfig.headers` 的值保持原样。Header 名称归一化为小写；归一化后重名、非法名称与控制字符会以不含值的错误信息拒绝。

`histogramAggregation`：

- `explicit_bucket_histogram`（默认）：为五个 A2A-T 时长指标（`task`、`authorization`、`workflow`、`step`、`substep`）配置固定的**秒**边界 `[0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1800, 3600]`。
- `base2_exponential_bucket_histogram`：所有 Histogram 指标使用指数直方图聚合。

### 实例标识

Trace、Metric、Log 三个 Provider 共用同一个 Resource。`service.instance.id` 按 Java 规则解析：

1. 若默认 Resource 已包含 `service.instance.id`，以其为起点。
2. 从左到右扫描 `OTEL_RESOURCE_ATTRIBUTES`，最后一个 `service.instance.id` 条目生效。
3. 对原始值做 trim，保留 `+`，并解码 `%XX`。
4. 结果为空、解码失败或长度超过 200 字符时回退为随机 UUID。

`service.name` 始终使用配置的 `serviceName`（显式选项或 `OTEL_SERVICE_NAME`，默认 `unknown_service`）。`OTEL_RESOURCE_ATTRIBUTES` 中的 `service.name` 不会覆盖它。

### 运行时与诊断

- `sdk.isEnabled()` 与 `sdk.runtimeStatus()` 只反映记录开关。`runtimeStatus()` 返回冻结的 `{ enabled, closed, reconfiguring }` 快照。`close()` 后仍可调用 `setEnabled()`，`close()` 不会强制把 `enabled` 设为 false。开关关闭时不创建新信号。
- `sdk.signalDefinitionVersions()` 返回冻结的 `{ a2at: "1.0.0", agent: "1.0.0", workflow: "1.0.0" }`。
- `sdk.diagnosticSummary()` 返回冻结的字符串 map，键与 Java `SdkConfig` 对应（`endpointOrigin` 仅保留 `scheme://authority`，以及 `protocol`、`serviceName`、`metricInterval`、`exportTimeout`、`histogramAggregation`、`*Source`、`captureA2aPayloads`、`redactSensitiveData`），并额外包含 `sdkVersion` 与 Provider 固定项的来源字段。`sdkVersion` 从 `package.json` 读取，不可用时为 `"unknown"`。不包含 Endpoint 路径、Header 或 TLS 材料。
- `sdk.exportFailureCounts()` 返回冻结的累计失败导出批次数 `{ trace, metric, log }`，不会因 `flush()` 或 `updateExporters()` 清零。
- `sdk.flush(timeoutMillis?)` / `sdk.forceFlush(timeoutMillis?)` 在 Provider `forceFlush` 失败或超时，或自上次 flush 以来有 Exporter 失败时返回 `false`。`sdk.close()` 幂等，并刷新、关闭 Provider。

`SdkConfig.diagnosticSummary(environ?)` 返回同样的字符串键配置摘要，但不含 SDK 版本与 Provider 固定来源覆盖。时长值使用 `PT...S` 形式，例如 `PT60S`、`PT10S`。

### 替换 Exporter

`sdk.updateExporters(config)` 会先构建替换 Exporter、刷新当前 Provider，再替换既有 Trace、Metric、Log 管线使用的 Exporter。SDK 已关闭、正在重新配置、配置无法解析、Exporter 构建失败或 Provider 固定项不同时返回 `false`。只允许修改 `endpoint`、`protocol`、`headers`、`exportTimeoutMillis` 与 TLS 凭据。Provider 固定项包括 `serviceName`、`metricIntervalMillis`、`histogramAggregation`、`captureA2aPayloads`、`redactSensitiveData`、`spanBatch` 和 `logBatch`。`enabled` 既不比较也不应用。

如果在切换前 flush 期间 SDK 被关闭，新 Exporter 会被关闭，更新失败且不会安装。安装完成后，旧 Exporter 关闭失败会让更新返回 `false`，但不会回滚替换；`diagnosticSummary()` 反映当前生效的配置。已退役 Exporter 会等待在途导出完成后再关闭。

## 脱敏、载荷与校验

- `redactSensitiveData` 默认为 `false`。只有设为 `true` 时，才会对结构化属性、日志正文、通用日志属性与异常消息中的凭据模式和 URL 用户信息/查询参数脱敏。清理始终执行长度限制：普通字符串 2048 字符，A2A request/response 载荷与消息日志正文 16384 字符。载荷清理保留引号，例如 `{"token":"[REDACTED]"}`。
- `captureA2aPayloads` 默认为 `true`。设为 `false` 时，在完整校验输入后，从 Trace、Span 属性更新、enrich 与结构化 Log 中移除 `gen_ai.agent.a2a.request` 和 `gen_ai.agent.a2a.response`，`message` 日志正文变为字面量 `[REDACTED]`。其他日志、通用日志正文与异常消息不受影响。
- 通用日志（`logRecord`）支持字符串、布尔值、安全整数、有限数值和字符串数组属性。开启脱敏时，匹配 Java `SENSITIVE_KEY` 模式的键会整值替换为 `[REDACTED]`。空/空白键、null/undefined 值、非有限数、非安全整数与不支持的类型会拒绝整条记录。
- 无效结构化信号不会向调用方抛异常。诊断只包含固定 reason：`UNKNOWN_SIGNAL`、`INVALID_KIND`、`INVALID_ATTRIBUTE`、`INVALID_TYPE`、`INVALID_VALUE`、`MISSING_REQUIRED_ATTRIBUTE`、`INVALID_EXTENSION`、`INVALID_ARGUMENT` 或 `INTERNAL_ERROR`。不会输出调用方传入的属性名或值。
- `gen_ai.system` 只接受且只写入小写 `a2a`。A2A 指标要求 `operation.name`，并自动写入 `gen_ai.system=a2a`；A2A 指标名不得带 `gen_ai.agent.a2at.` 前缀。非 A2A 指标的必填维度必须存在且不能是空白字符串。整数指标要求 JavaScript 安全整数；负数、`NaN` 与无穷大均被拒绝。
- 异常日志只导出 `exception.type` 与 `exception.message`，从不导出堆栈。`logRecord` 支持 `eventName`、`timestamp`（JavaScript `Date`）、`exception` 和 `context`。

## SignalNames 与随包定义

`SignalNames` 是导出的冻结命名空间对象，包含 `Trace`、`Metric`、`Log`、`Attribute` 四组。常量与 Java `SignalNames` 完全一致：19 个 Trace 常量（含 `step.`、`substep.` 和 `workflow`）、17 个 Metric、5 个 Log、65 个 Attribute。

<pre><code>import { SignalNames } from "openan-observability-sdk";

observe.metric(SignalNames.Metric.TASK_DURATION, 42, { "task.type": "diagnosis" });
observe.log(SignalNames.Log.AGENT_LCM, "INFO", "agent online", {
  "gen_ai.agent.name": "diagnosis-agent",
  "agent.state": "online",
});</code></pre>

YAML 目录在运行时从包的 `config` 目录加载。信号定义带版本（`1.0.0`）；维护方式与一致性测试见 [doc/zh/开发指南.md](doc/zh/开发指南.md)。

## 开发与测试

<pre><code>npm run typecheck
npm run typecheck:examples
npm test
npm run test:identity</code></pre>

`npm test` 会构建包并运行 `test/*.test.mjs` 下的 `node:test` 测试，不依赖外部 Collector。测试覆盖 YAML 一致性、信号校验、流式父子语义、扩展规则、载荷/脱敏行为、通用日志与异常、指标、配置/环境变量、运行时生命周期、Exporter 替换、实例标识、上下文传播、`TaskTraceContext` 与 `A2AStreamCancellation`。

## 许可证

Apache License 2.0。详见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE)。

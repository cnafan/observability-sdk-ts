# API 参考

## 兼容性

TypeScript SDK 以 Java 核心 SDK v1.0.0 为行为基线。信号定义与 Java `observability/zh/*.yaml` 逐字节一致（`a2at`、`agent`、`workflow`，版本 `1.0.0`）。Java 专用适配模块（`observability-sdk-a2a-java`、`observability-sdk-log4j2`）不属于本包。下列 API 保留既有 TypeScript 命名，同时补充与 Java 等价的能力。

## 启动和管理 SDK

`ObservabilitySdk.start(config?)` 解析显式配置与支持的环境变量，创建 Trace、Metric、Log Provider 并返回 SDK 实例。当前依赖要求 Node.js 22.15 或更高版本。`start(null)` 抛出 `TypeError`。

- `sdk.observe()` 返回 `Observability` 门面。
- `sdk.setEnabled(value)` 修改记录开关；`close()` 后仍可调用。
- `sdk.isEnabled()` 只反映记录开关（`close()` 后亦然），不代表导出健康状态。
- `sdk.runtimeStatus()` 返回冻结的 `{ enabled, closed, reconfiguring }` 快照。
- `sdk.signalDefinitionVersions()` 返回冻结的 `{ a2at: "1.0.0", agent: "1.0.0", workflow: "1.0.0" }`。
- `sdk.diagnosticSummary()` 返回冻结的字符串 map：`endpointOrigin`（仅 `scheme://authority`）、`protocol`、`serviceName`、`metricInterval`、`exportTimeout`、`histogramAggregation`、`histogramAggregationSource`、`captureA2aPayloads`、`redactSensitiveData`、`endpointSource`、`protocolSource`、`serviceNameSource`、`metricIntervalSource`、`exportTimeoutSource`、`headersSource`、`sdkVersion`，以及 Provider 固定项的 `serviceNameSource`、`metricIntervalSource`、`histogramAggregationSource`。`sdkVersion` 从 `package.json` 读取，不可用时为 `"unknown"`。不包含 Endpoint 路径、Header 值或 TLS 材料。
- `sdk.exportFailureCounts()` 返回冻结的累计失败导出批次数 `{ trace, metric, log }`，不会因 flush 或 Exporter 更新清零。队列丢弃、被拒绝的输入与未到达 Exporter 的失败不计入。
- `sdk.flush(timeoutMillis?)` / `sdk.forceFlush(timeoutMillis?)` 刷新所有 Provider；Provider flush 失败或超时，或自上次 flush 以来有 Exporter 失败时返回 `false`。同时更新已报告失败计数。默认超时 30000 毫秒。
- `sdk.close()` 刷新并关闭 Provider，幂等，重复调用返回同一 Promise，且不会改变配置的 `enabled` 开关。
- `sdk.updateExporters(config)` 替换既有管线使用的 Exporter，见下文。
- `sdk.getTracerProvider()`、`sdk.getMeterProvider()`、`sdk.getLoggerProvider()` 返回 SDK 自有的 OpenTelemetry Provider，供第三方埋点使用。

## 配置

`ObservabilitySdk.start` 接受 `SdkConfigOptions`，也可传入 `new SdkConfig(options)`。`config.resolve(environ?)` 返回解析后的配置；`config.diagnosticSummary(environ?)` 返回字符串键诊断摘要。配置中的时长单位为毫秒；Metric 仪器使用 YAML 单位（所有时长 Metric 使用秒）。

| 配置项 | 环境变量 | 默认值 | 说明 |
|---|---|---|---|
| `endpoint` | `OTEL_EXPORTER_OTLP_ENDPOINT` | 随协议选择 | Collector 基础 URL。HTTP/protobuf 会补上 `/v1/traces`、`/v1/metrics`、`/v1/logs`。 |
| `protocol` | `OTEL_EXPORTER_OTLP_PROTOCOL` | `grpc` | 支持 `grpc` 和 `http/protobuf`。 |
| `serviceName` | `OTEL_SERVICE_NAME` | `unknown_service` | 设置资源属性 `service.name`，始终覆盖 `OTEL_RESOURCE_ATTRIBUTES` 中的 `service.name`。 |
| `metricIntervalMillis` | `OTEL_METRIC_EXPORT_INTERVAL` | `60000` | 正的安全整数（`>= 1`）。 |
| `exportTimeoutMillis` | `OTEL_EXPORTER_OTLP_TIMEOUT` | `10000` | 非负安全整数；`0` 表示不设置 Exporter 截止时间。 |
| `headers` | `OTEL_EXPORTER_OTLP_HEADERS` | 环境变量或空 | 显式值保持原样。名称归一化为小写；重名与非法字符会被拒绝。 |
| `trustedCertificate` | `OTEL_EXPORTER_OTLP_CERTIFICATE` | 系统信任库 | 用于 HTTPS Collector TLS 校验的 PEM CA 文件。 |
| `clientCertificate`、`clientPrivateKey` | — | 未设置 | 双向 TLS 的 PEM 对；必须同时配置。 |
| `enabled` | — | `true` | 初始记录状态。 |
| `histogramAggregation` | `OTEL_EXPORTER_OTLP_METRICS_DEFAULT_HISTOGRAM_AGGREGATION` | `explicit_bucket_histogram` | 也支持 `base2_exponential_bucket_histogram`；大小写不敏感。 |
| `captureA2aPayloads` | — | `true` | 为 false 时省略 A2A request/response 属性，并把 message 日志正文替换为 `[REDACTED]`。 |
| `redactSensitiveData` | — | `false` | 为 true 时脱敏凭据与 URL 用户信息/查询参数。 |
| `spanBatch`、`logBatch` | — | 队列 `2048`、批次 `512` | 支持 `maxQueueSize`、`maxExportBatchSize`、`scheduleDelayMillis`（默认 5000 / 1000）、`exportTimeoutMillis`（默认 30000）。延迟与超时允许为 0。 |

环境变量中的 Header 值按 Java `URLDecoder` 语义解码：`%XX` 解码，`+` 解码为空格。显式 Header 值不进行解码。配置错误会指出设置名，但不回显调用方传入的值。

`histogramAggregation=explicit_bucket_histogram` 为 `gen_ai.agent.a2at.{task,authorization,workflow,step,substep}.duration` 配置固定的**秒**边界 `[0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1800, 3600]`。`base2_exponential_bucket_histogram` 对所有 Histogram 仪器应用指数直方图聚合。

来源以 `builder`（显式选项）、`environment` 或 `default` 表示。

### 实例标识

三个 Provider 共用同一个 Resource。`service.instance.id` 先从默认 Resource 取值（若存在），再从 `OTEL_RESOURCE_ATTRIBUTES` 从左到右扫描。最后一个 `service.instance.id` 条目生效；原始值做 trim，保留 `+`，并解码 `%XX`。结果为空、无法解码或超过 200 字符时回退为随机 UUID。`service.name` 始终使用配置的 `serviceName`。

### 替换 Exporter

`sdk.updateExporters(config)` 返回 `Promise<boolean>`。SDK 已关闭、正在重新配置、配置解析或 Exporter 构建失败，或 Provider 固定项不同时返回 `false`。只允许修改 `endpoint`、`protocol`、`headers`、`exportTimeoutMillis` 与 TLS 凭据。Provider 固定项为 `serviceName`、`metricIntervalMillis`、`histogramAggregation`、`captureA2aPayloads`、`redactSensitiveData`、`spanBatch`、`logBatch`。`enabled` 既不比较也不应用。

方法先构建替换 Exporter、刷新当前 Provider，再一次性替换三个 Exporter。若刷新期间 SDK 关闭，新 Exporter 会被关闭，更新失败且不会安装。安装完成后，旧 Exporter 关闭失败会让更新返回 `false`，但不会回滚替换；`diagnosticSummary()` 反映当前生效配置。已退役 Exporter 会等待在途导出完成后再关闭。

## Observability

`observe.isEnabled()` 返回当前记录开关。

### trace

`observe.trace(name, kind, attributes?, parent?)` 启动配置的 Span 并返回 `ObservationSpan`。无效或不支持的 Span 返回无效 no-op 句柄并输出不含值的告警。`kind` 为 `SignalKind`（`INTERNAL`、`CLIENT`、`SERVER`、`PRODUCER`、`CONSUMER`）或对应的 OpenTelemetry `SpanKind` 数值。

- A2A Trace 名称使用 JSON-RPC 方法名。`GetExtendedAgentCard` 与 `SendPushNotification` 仅支持 CLIENT；其他列表操作接受 CLIENT 或 SERVER。
- `SendMessage` 与 `SendStreamingMessage` 会把所选扩展属性合并进 A2A Span 属性集。`SendStreamingMessage-event`、`SendStreamingMessage-end` 与 `SendPushNotification` 只接受所选扩展的 `extension.name`。`SubscribeToTask`、`SubscribeToTask-event`、`SubscribeToTask-end` 及其他 A2A 名称拒绝扩展。
- `SendStreamingMessage-event` 与 `SubscribeToTask-event` 使用 `stream_event_attributes` 属性集（含 `streaming-event`、任务状态与 Artifact 字段）。其他 A2A Span 使用 `span_attributes`，上述受限扩展情况除外。
- `SendStreamingMessage-event`、`SendStreamingMessage-end`、`SubscribeToTask-event`、`SubscribeToTask-end` 都是普通 Span：以显式 `parent` 或当前 active context 作为 parent，没有有效上下文时自然成为根 Span，不会强制 root，也不会添加 Span Link。
- Workflow、Step、Substep Span 要求 `INTERNAL` 类型。命名 Trace 为 `workflow`、`step.<name>`、`substep.<name>`。

属性在启动 Span 前原子校验。`gen_ai.system` 仅在 Metric 上有效，且只接受小写 `a2a`。

### metric

`observe.metric(metricId, value, attributes?, spanOrOptions?)` 记录配置的 Counter 或 Histogram 样本。`metricId` 可为 YAML Metric 键（如 `task.duration`）、完整 A2A-T 名称（`gen_ai.agent.a2at.task.duration`）或完整 A2A 协议 Metric 名称。A2A 协议指标（`gen_ai.client.operation.duration`、`gen_ai.agent.a2a.streaming.duration`）禁止使用 `gen_ai.agent.a2at.` 前缀。

数值必须有限且非负。整数指标要求 JavaScript 安全整数。A2A 指标要求 `operation.name` 并始终写入 `gen_ai.system=a2a`。非 A2A 指标的必填维度必须存在且为非空白字符串。第四个参数可为 `ObservationSpan`（PR4 形式）或 `{ span?, context? }`；上下文会传给 Metrics API 供 exemplar 采样。

### log

`observe.log(name, severity, body, attributes?, { span?, context? }?)` 发送结构化 Log。`severity` 可选 `LogSeverity.TRACE`、`DEBUG`、`INFO`、`WARN`、`ERROR` 或 `FATAL`（大小写不敏感）。`span` 与 `context` 最多传入一个。`message` 日志必须携带 `extension.name` 以选择扩展日志属性集；命名日志为 `agent.lcm`、`step`、`substep`、`workflow`。消息正文按载荷清理（上限 16384；关闭载荷捕获时为字面量 `[REDACTED]`）。其他结构化日志正文使用 2048 字符清理上限。

### logRecord

`observe.logRecord(severity, body, attributes?, { eventName?, timestamp?, exception?, context? }?)` 发送不使用预定义信号 Schema 的通用 OpenTelemetry Log。`timestamp` 为 JavaScript `Date`，`exception` 为 `Error`。属性支持字符串、布尔值、安全整数、有限数值和字符串数组；空/空白键、null/undefined 值、非有限数、非安全整数与不支持的类型会拒绝整条记录。开启脱敏时，匹配 Java `SENSITIVE_KEY` 模式的键会整值替换为 `[REDACTED]`。

异常只贡献 `exception.type` 与清理后的 `exception.message`，从不导出堆栈。非空白的 `eventName` 会被清理并写入记录。正文使用 2048 字符清理上限。

### enrichA2ASpan 与 borrowA2ASpan

`observe.enrichA2ASpan(span, name, attributes): boolean` 按与 `trace` 相同的 Span/扩展规则，把配置的 A2A/A2A-T 属性写入已有 recording Span。它不创建也不结束 Span，不强制必填字段；SDK 被禁用、Span 非 recording、名称不是 A2A 名称或属性被拒绝时返回 `false`。关闭载荷捕获时会移除 A2A request/response 属性。

`observe.borrowA2ASpan(span, name, attributes): ObservationSpan | undefined` 为已有 recording A2A Span 返回句柄。句柄有效，其 `context` 包含被借用 Span，且不是所有者：`close()`/`end()` 永远不会结束底层 Span。Span 生命周期由所有者控制；所有者结束后写入的属性无法导出。SDK 被禁用、Span 非 recording、名称不是 A2A 名称或扩展被拒绝时返回 `undefined`。

## ObservationSpan

`ObservationSpan` 提供 `context`、`valid`、`spanContextInfo`、`attributes(attributes)`、`ok()`、`error(error?)`、`makeCurrent(callback)`、`close()` 和 `end()`。

- `context` 是包含该 Span 的已存上下文；no-op 句柄动态跟随 active context。
- `attributes()` 原子校验并写入属性；无效输入输出固定 reason 告警，不抛异常。
- `error()` 只标记失败；`error(error)` 额外添加名为 `exception` 的事件，仅含 `exception.type` 与清理后的 `exception.message`，不调用 `recordException`，不含堆栈。传入非 `Error` 值（包括 `null`）会抛出 `TypeError`。
- `makeCurrent(callback)` 在 Span 为 active 的上下文中执行同步或异步回调。
- `close()`/`end()` 对自有 Span 只结束一次；借用句柄不会结束底层 Span。

## Trace 上下文传播

`TraceContextPropagation` 提供 W3C Trace Context 工具：

- `inject(carrier, setter?)` 注入 active context；`inject(context, carrier, setter?)` 注入已捕获上下文。两者都返回 carrier。
- `extract(carrier, getter?)` 从 `ROOT_CONTEXT` 提取；没有有效 Header 时返回 `ROOT_CONTEXT`。
- `extractToCurrent(carrier, getter?)` 从当前 active context 提取并 attach，返回 `{ dispose() }`。
- `runWithExtracted(carrier, callback, getter?)` 在从 root 提取的上下文中执行同步或异步回调。
- `capture()` 返回 active `Context`。
- `wrap(context, task)` 返回一个在指定上下文中执行 `task`、结束后恢复原上下文的函数。

`TaskTraceContext` 只为持久化任务保存 `traceparent` 与 `tracestate`：

- `TaskTraceContext.capture(context = context.active())` 返回 `TaskTraceContext`；上下文没有有效 Span 时返回 `undefined`。
- `TaskTraceContext.fromHeaders(headers)` 校验存储的 Header，忽略其他字段；没有有效 Span 上下文时返回 `undefined`。
- `taskTraceContext.headers` 是仅包含 W3C Trace Header 的冻结 map。
- `taskTraceContext.restore()` 从 `ROOT_CONTEXT` 提取远端上下文，独立于当前工作线程上下文。

## A2AStreamCancellation

`A2AStreamCancellation` 是 `SpanProcessor`，由 `ObservabilitySdk` 自动注册。`A2AStreamCancellation.makeCurrent(extension?)` 返回可释放作用域（`{ dispose() }`），标记同步流取消。作用域内启动的 `SERVER` 类型 `SendStreamingMessage-end` Span 会写入 `gen_ai.agent.a2a.operation.name=SendStreamingMessage` 与 `a2a.stream.cancelled=true`；若 `extension` 是已知扩展名，还会以小写写入 `gen_ai.agent.a2at.extension.name`。该处理器也可手动安装到 `TracerProvider`。

## SignalNames

`SignalNames` 是冻结命名空间对象，含 `Trace`、`Metric`、`Log`、`Attribute` 冻结分组。常量与 Java `SignalNames` 一致：19 个 Trace 常量（16 个 A2A 名称加 `step.`、`substep.`、`workflow`）、17 个 Metric、5 个 Log、65 个 Attribute。

## 校验、载荷与诊断

结构化信号拒绝不会向调用方抛异常。`console.warn` 只输出 `Observation <signal> rejected reason=<REASON>`（或等价的 `A2A span ...` 消息），reason 为 `UNKNOWN_SIGNAL`、`INVALID_KIND`、`INVALID_ATTRIBUTE`、`INVALID_TYPE`、`INVALID_VALUE`、`MISSING_REQUIRED_ATTRIBUTE`、`INVALID_EXTENSION`、`INVALID_ARGUMENT` 或 `INTERNAL_ERROR` 之一，不包含调用方传入的名称或值。

`redactSensitiveData` 默认关闭。清理始终把普通字符串截断到 2048 字符、把 A2A 载荷/消息正文截断到 16384 字符。开启脱敏时，载荷中的带引号凭据值会被屏蔽并保留引号；URL 用户信息、查询参数与 fragment 会被移除。`captureA2aPayloads=false` 时，在完整校验后移除 `gen_ai.agent.a2a.request` 与 `gen_ai.agent.a2a.response`，并把 `message` 日志正文替换为 `[REDACTED]`。

## 已知限制

- 当前 OpenTelemetry JS Metrics SDK 接受 Metric 记录时的上下文，但不导出 exemplars；Java SDK 可导出。
- 不移植 Java 专用适配模块；外部实现请使用低层 A2A API 与 Provider getter。
- SDK 不会替换应用的全局 Tracer、Meter、Logger Provider；只有尚未注册 Context Manager 时才安装 OpenTelemetry 异步上下文管理器。
- 批处理器与周期 Metric Reader 的超大定时值会被限制到 Node.js 定时器范围内。

# Signal catalog

[简体中文](../zh/信号目录.md) · [Configuration guide](configuration.md) · [OpenTelemetry mapping](otel-mapping.md) · [API reference](api-reference.md)

The bundled YAML files under `src/config` are the source of truth for accepted signal names, attribute allowlists, required fields, types, units, and extension rules. They are byte-identical to the Java v1.0.0 Chinese resources (`a2at.yaml`, `agent.yaml`, and `workflow.yaml`) and declare version `1.0.0`. The SDK loads them at runtime from `dist/config`. This page summarizes coverage and rules; use the YAML for the complete allowlists and required fields.

The catalog defines 65 attributes, 17 metrics, 5 log names, and 19 trace names (16 A2A protocol names plus `workflow`, `step.<name>`, and `substep.<name>`). Defining a signal does not record it automatically: the application or an adapter must call the matching API or produce the corresponding OpenTelemetry data.

## Coverage summary

| Category | Traces | Metrics | Logs |
|---|---|---|---|
| A2A / A2A-T | 16 A2A protocol spans; extension attributes are added to message spans | 2 A2A protocol duration histograms plus 7 A2A-T metrics (`task`, `negotiation`, `notification`, `authorization`) | `message` |
| Workflow | `workflow`, `step.<name>` | `workflow.duration`, `workflow.count`, `step.duration`, `step.count` | `workflow`, `step` |
| Agent | `substep.<name>` | `substep.duration`, `substep.count`, and two token usage counters | `agent.lcm`, `substep` |

Counts by category: Workflow 4 metrics / 2 traces / 2 logs; A2A-T 9 metrics / 16 traces / 1 log; Agent 4 metrics / 1 trace / 2 logs. Total: 17 metrics, 19 traces, 5 logs.

### Trace names and kinds

A2A protocol names (16): `SendMessage`, `SendStreamingMessage`, `SendStreamingMessage-event`, `SendStreamingMessage-end`, `GetTask`, `CancelTask`, `ListTasks`, `SubscribeToTask`, `SubscribeToTask-event`, `SubscribeToTask-end`, `CreateTaskPushNotificationConfig`, `GetTaskPushNotificationConfig`, `ListTaskPushNotificationConfigs`, `DeleteTaskPushNotificationConfig`, `GetExtendedAgentCard`, and `SendPushNotification`.

- `GetExtendedAgentCard` and `SendPushNotification` accept only `CLIENT` kind. `SendPushNotification` represents an outbound server push but is recorded as a `CLIENT` span. All other A2A names accept `CLIENT` or `SERVER`.
- `workflow`, `step.<name>`, and `substep.<name>` require `INTERNAL` kind.
- `SendStreamingMessage-event`, `SendStreamingMessage-end`, `SubscribeToTask-event`, and `SubscribeToTask-end` are ordinary spans. They use an explicit parent or the current active context and become root spans when no valid context exists; they never force a root context or add a Span Link.
- `SendStreamingMessage-event` and `SubscribeToTask-event` use the `stream_event_attributes` set (including `streaming-event`, task status, and artifact fields). Other A2A spans use the common `span_attributes` set unless an extension rule below says otherwise.

### Metrics

| Metric key (API input) | OpenTelemetry name | Kind / value | Unit | Required dimensions |
|---|---|---|---|---|
| `gen_ai.client.operation.duration` | `gen_ai.client.operation.duration` | Histogram / number | `s` | `operation.name` |
| `gen_ai.agent.a2a.streaming.duration` | `gen_ai.agent.a2a.streaming.duration` | Histogram / number | `s` | `operation.name` |
| `task.duration` | `gen_ai.agent.a2at.task.duration` | Histogram / number | `s` | `task.type` |
| `task.count` | `gen_ai.agent.a2at.task.count` | Counter / integer | — | `task.type` |
| `negotiation.rounds` | `gen_ai.agent.a2at.negotiation.rounds` | Histogram / integer | `{round}` | — |
| `negotiation.count` | `gen_ai.agent.a2at.negotiation.count` | Counter / integer | — | — |
| `notification.count` | `gen_ai.agent.a2at.notification.count` | Counter / integer | — | — |
| `authorization.count` | `gen_ai.agent.a2at.authorization.count` | Counter / integer | — | `authorization.stage` |
| `authorization.duration` | `gen_ai.agent.a2at.authorization.duration` | Histogram / number | `s` | `authorization.stage` |
| `workflow.duration` | `gen_ai.agent.a2at.workflow.duration` | Histogram / number | `s` | `workflow.type`, `workflow.status` |
| `workflow.count` | `gen_ai.agent.a2at.workflow.count` | Counter / integer | — | `workflow.type`, `workflow.status` |
| `step.duration` | `gen_ai.agent.a2at.step.duration` | Histogram / number | `s` | `workflow.step.status`, `gen_ai.agent.name` |
| `step.count` | `gen_ai.agent.a2at.step.count` | Counter / integer | — | `workflow.step.status`, `gen_ai.agent.name` |
| `substep.duration` | `gen_ai.agent.a2at.substep.duration` | Histogram / number | `s` | `substep.status`, `gen_ai.agent.name` |
| `substep.count` | `gen_ai.agent.a2at.substep.count` | Counter / integer | — | `substep.status`, `gen_ai.agent.name` |
| `gen_ai.client.inference.usage.input_tokens` | `gen_ai.client.inference.usage.input_tokens` | Counter / integer | `{token}` | `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.token.modality` |
| `gen_ai.client.inference.usage.output_tokens` | `gen_ai.client.inference.usage.output_tokens` | Counter / integer | `{token}` | `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.token.modality` |

All seven duration metrics use seconds (`unit: s`): `gen_ai.client.operation.duration`, `gen_ai.agent.a2a.streaming.duration`, `task.duration`, `authorization.duration`, `workflow.duration`, `step.duration`, and `substep.duration`. Record a 42-second duration as `42`, not `42000`. TypeScript configuration fields such as `metricIntervalMillis` and batch delays remain milliseconds. Integer metrics require safe JavaScript integers. `observe.metric` requires finite, non-negative values. A2A protocol metrics require `operation.name` and automatically write `gen_ai.system=a2a`; non-A2A metric required dimensions must be present and nonblank.

### Logs

| Log name (EventName) | Required attributes | Notes |
|---|---|---|
| `message` | `extension.name` plus the selected extension's required fields | Selects the extension log allowlist; `task-t` also requires `task.type`. |
| `workflow` | `workflow.id`, `workflow.type`, `workflow.status` | Also allows `workflow.name`, `workflow.session_id`, `workflow.automated`, `business.domain`, and `business.customer`. |
| `step` | `workflow.step.name`, `workflow.step.id`, `workflow.step.status` | Also allows `workflow.step.owner_agent` and `workflow.step.automated`. |
| `agent.lcm` | `gen_ai.agent.name`, `agent.state` | Also allows `agent.role` and `agent.skills`. |
| `substep` | `gen_ai.agent.name`, `substep.name`, `substep.status` | Also allows `substep.automated`, `workflow.step.name`, and `workflow.step.id`. |

## SignalNames

`SignalNames` is an exported frozen namespace object with `Trace`, `Metric`, `Log`, and `Attribute` frozen groups. The constants match Java `SignalNames`: 19 trace constants (16 A2A names plus `STEP_PREFIX`, `SUBSTEP_PREFIX`, and `WORKFLOW`), 17 metrics, 5 logs, and 65 attributes. `STEP_PREFIX` (`step.`) and `SUBSTEP_PREFIX` (`substep.`) require a nonempty suffix. A constant only supplies a name; the YAML allowlist, required fields, and types still apply.

```ts
import { SignalNames } from "openan-observability-sdk";

observe.metric(SignalNames.Metric.TASK_DURATION, 42, { "task.type": "diagnosis" });
observe.metric(SignalNames.Metric.TASK_COUNT, 1, { "task.type": "diagnosis" });
observe.log(SignalNames.Log.AGENT_LCM, "INFO", "agent online", {
  "gen_ai.agent.name": "diagnosis-agent",
  "agent.state": "online",
});
observe.trace(`${SignalNames.Trace.STEP_PREFIX}collect`, "INTERNAL", {
  "workflow.step.name": "collect",
  "workflow.step.id": "collect-1",
  "workflow.step.status": "running",
});
```

## Extension rules

`extension.name` is the only enum-constrained attribute. Accepted values are `task-t`, `negotiation-t`, `notification-t`, and `authorization-t`; values are normalized to lowercase, and an unknown value is rejected.

- `SendMessage` and `SendStreamingMessage`: when `extension.name` is present, the selected extension's span allowlist is merged into the common A2A span allowlist, and the extension's required fields apply. Without an extension, the common allowlist applies.
- `SendStreamingMessage-event`, `SendStreamingMessage-end`, and `SendPushNotification`: if an extension is selected, only `extension.name` from that extension is accepted (and becomes required); other extension attributes are rejected. Without an extension, the base span set applies.
- `SubscribeToTask`, `SubscribeToTask-event`, `SubscribeToTask-end`, and all other A2A names reject extensions.
- The `message` log requires `extension.name` and uses the selected extension's log allowlist and required fields.
- Metrics use their own dimensions and do not accept `extension.name`.
- `task.status`, `notification.result`, and `authorization.result` are terminal fields accepted on the matching spans and logs (and in the corresponding metric dimensions); the application writes them when the operation ends. `workflow.automated` is valid on workflow traces, metrics, and logs. `workflow.step.automated` and `substep.automated` are trace/log-only attributes.
- Attribute keys may be YAML short names or the declared OpenTelemetry names; do not pass both aliases for the same attribute. `gen_ai.system` is valid only on metrics and only as lowercase `a2a`.

## YAML is the source of truth

- The three YAML files are copied byte-for-byte from Java v1.0.0; `test/signal-definitions.test.mjs` pins their SHA-256 hashes. Do not edit only the documentation to add, remove, or tighten a signal.
- When a definition changes, update the YAML version, the parity hashes, `SignalNames` where applicable, and both language versions of this catalog, the API reference, and the development guide together.
- Removing or tightening a published signal, attribute, type, required field, or metric dimension is a breaking change.
- `sdk.signalDefinitionVersions()` returns `{ a2at: "1.0.0", agent: "1.0.0", workflow: "1.0.0" }` for this catalog version.

See the [development guide](development-guide.md) for loader checks and maintenance, and the [OTel mapping](otel-mapping.md) for exported names and data shapes.

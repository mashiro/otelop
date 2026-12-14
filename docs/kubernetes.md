# Kubernetes health probes

Add the following fields to the otelop container in your Pod template.
The kubelet needs to reach the HTTP listener on the Pod IP. The published Docker image
already listens on all interfaces. The example sets the address explicitly.

**Restrict access to port 4319.** The probes share a listener with the unauthenticated
web UI and GraphQL API. The kubelet can probe the Pod directly without a public Service.

```yaml
env:
  - name: OTELOP_HTTP
    value: "0.0.0.0:4319"
ports:
  - name: http
    containerPort: 4319
startupProbe:
  httpGet:
    path: /readyz
    port: http
  periodSeconds: 2
  failureThreshold: 30
livenessProbe:
  httpGet:
    path: /healthz
    port: http
  periodSeconds: 10
readinessProbe:
  httpGet:
    path: /readyz
    port: http
  periodSeconds: 5
```

## What the probes tell you

| Probe | Path | Behavior |
| --- | --- | --- |
| Startup | `/readyz` | Allows about 60 seconds for initialization with the settings above. |
| Liveness | `/healthz` | Returns `200 ok` while the HTTP handler can respond. |
| Readiness | `/readyz` | Returns `200 ok` after initialization with a running Collector and `503 not ready` during shutdown. |

A ready Pod can still have storage or forwarding problems. The probes do not query DuckDB
or contact upstream exporters. If telemetry is missing, check the container logs and
[monitor write queue drops](configuration.md#monitor-write-queue-drops).

See the Kubernetes [probe documentation](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/) for timing and failure thresholds.

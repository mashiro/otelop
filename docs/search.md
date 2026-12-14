# Search and filters

## Find a slow request and its logs

1. Open **Traces** and select the time window when the problem occurred.
2. Press `/`, type `service_name:api duration_ms:>=500`, and press Enter.
   Replace `api` with your service name. Both conditions must match the same span.
3. Open a trace and inspect the waterfall. Use **Logs** to see records with the same trace ID.
4. Copy the URL to share your filters and time window with someone who has access to the same server.

Filters apply to live and stored data, including older results fetched with **Load more**.
If a query returns nothing, check the time window and pause individual conditions to narrow down the cause.

## Filter builder

Use **Add filter** to choose a key, operator, and value.

- Standard log keys: `trace_id`, `span_id`, `service_name`, `severity_text`, `severity_number`, `body`
- Standard trace keys: `trace_id`, `span_id`, `parent_span_id`, `service_name`, `name`, `kind`, `status_code`, `status_message`, `duration_ms`
- Attribute keys are suggested from stored data in the selected time window, or can be typed as `attributes.key` / `resource.key`
- Operators cover equality, exclusion, contains, wildcard matching, existence, and numeric comparisons
- Conditions are combined with AND. Trace conditions must all match the same span
- Click a condition to edit it, pause it temporarily, or remove it
- The details panel offers filter buttons for standard fields, attributes, and resource values

The URL also preserves paused conditions and free text.

## Query syntax

The same conditions can be typed into the search box and applied with Enter:

```text
attributes.http.method:GET
attributes.http.status_code:500 AND resource.service.name:api
attributes.user.name:"Alice Smith"
attributes.http.route:/api/*
attributes.error.type:*
failed attributes.http.method:GET
```

| Syntax | Meaning |
|---|---|
| `attributes.key:value` | Signal attribute equals `value` (full match, case-insensitive) |
| `resource.key:value` | Resource attribute equals `value` |
| `key:/api/*` | Unquoted `*` is a wildcard |
| `key:*` | Attribute exists (non-null) |
| `key:"Alice Smith"` | Quoted values use JSON string escaping and match literally, including `*` |
| `key:~"*request failed*"` | Wildcard match on a value containing spaces |
| `key:>=500` | Numeric comparison; applies only to numeric values |
| `-key:value` | Exclude matches, including records where the key is missing |
| `a:1 b:2` or `a:1 AND b:2` | Combine conditions with AND |
| `failed` | Free text |

Keys are case-sensitive and dots are part of the key. String, number, and boolean values are all matched. Free text in Logs searches body, service, severity, trace ID, and the JSON of attributes and resource, including nested keys and values. `OR`, the `NOT` keyword, and grouping are not supported; incomplete filters are treated as free text.

package graphql

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"strings"

	gql "github.com/graph-gophers/graphql-go"

	"github.com/mashiro/otelop/internal/storage"
)

func (r *Resolver) ServiceMap(ctx context.Context, args struct {
	From    *gql.Time
	To      *gql.Time
	Service *string
}) ([]*serviceMapEdgeResolver, error) {
	from, to := r.resolveWindow(args.From, args.To)
	edges, err := r.storage.ServiceMap(ctx, from, to, stringArg(args.Service))
	if err != nil {
		return nil, err
	}
	return serviceMapEdges(edges), nil
}

func (r *TraceResolver) ServiceMap(ctx context.Context) ([]*serviceMapEdgeResolver, error) {
	edges, err := r.storage.TraceServiceMap(ctx, r.id)
	if err != nil {
		return nil, err
	}
	return serviceMapEdges(edges), nil
}

func serviceMapEdges(edges []storage.ServiceMapEdge) []*serviceMapEdgeResolver {
	out := make([]*serviceMapEdgeResolver, len(edges))
	for i := range edges {
		out[i] = &serviceMapEdgeResolver{edge: &edges[i]}
	}
	return out
}

type serviceMapEdgeResolver struct{ edge *storage.ServiceMapEdge }

func (r *serviceMapEdgeResolver) Source() string { return r.edge.Source }
func (r *serviceMapEdgeResolver) Async() bool    { return r.edge.Async }
func (r *serviceMapEdgeResolver) Target() *serviceMapTargetResolver {
	return &serviceMapTargetResolver{edge: r.edge}
}
func (r *serviceMapEdgeResolver) Calls() int32   { return int32(r.edge.Calls) }
func (r *serviceMapEdgeResolver) Errors() int32  { return int32(r.edge.Errors) }
func (r *serviceMapEdgeResolver) P50Ms() float64 { return r.edge.P50Ms }
func (r *serviceMapEdgeResolver) P95Ms() float64 { return r.edge.P95Ms }
func (r *serviceMapEdgeResolver) P99Ms() float64 { return r.edge.P99Ms }
func (r *serviceMapEdgeResolver) OperationCount() int32 {
	return int32(len(r.edge.Operations))
}

func (r *serviceMapEdgeResolver) Operations(args struct{ First int32 }) ([]*serviceMapOperationResolver, error) {
	if args.First < 1 || args.First > 100 {
		return nil, fmt.Errorf("first must be between 1 and 100")
	}
	operations := r.edge.Operations[:min(int(args.First), len(r.edge.Operations))]
	out := make([]*serviceMapOperationResolver, len(operations))
	for i := range operations {
		out[i] = &serviceMapOperationResolver{edge: r.edge, operation: &operations[i]}
	}
	return out, nil
}

// The attribute a remote target's name and detail were read from, by kind.
var serviceMapTargetAttributes = map[storage.ServiceMapTargetKind][2]string{
	storage.ServiceMapTargetDatabase:  {"db.system.name", "db.namespace"},
	storage.ServiceMapTargetMessaging: {"messaging.system.name", "messaging.destination.name"},
	storage.ServiceMapTargetAddress:   {"server.address", ""},
}

// targetAttributes lists a remote target's identifying attributes in a
// stable order; a service target has none.
func targetAttributes(edge *storage.ServiceMapEdge) [][2]string {
	keys, ok := serviceMapTargetAttributes[edge.TargetKind]
	if !ok {
		return nil
	}
	attributes := [][2]string{{keys[0], edge.Target}}
	if keys[1] != "" && edge.TargetDetail != "" {
		attributes = append(attributes, [2]string{keys[1], edge.TargetDetail})
	}
	return attributes
}

type serviceMapTargetResolver struct{ edge *storage.ServiceMapEdge }

func (r *serviceMapTargetResolver) Kind() string { return strings.ToUpper(string(r.edge.TargetKind)) }
func (r *serviceMapTargetResolver) Name() string { return r.edge.Target }
func (r *serviceMapTargetResolver) Attributes() JSONMap {
	attributes := JSONMap{}
	for _, attribute := range targetAttributes(r.edge) {
		attributes[attribute[0]] = attribute[1]
	}
	return attributes
}

type serviceMapOperationResolver struct {
	edge      *storage.ServiceMapEdge
	operation *storage.ServiceMapOperation
}

func (r *serviceMapOperationResolver) Name() string        { return r.operation.Name }
func (r *serviceMapOperationResolver) SpanService() string { return r.operation.SpanService }
func (r *serviceMapOperationResolver) SpanKind() string    { return r.operation.SpanKind }
func (r *serviceMapOperationResolver) Calls() int32        { return int32(r.operation.Calls) }
func (r *serviceMapOperationResolver) Errors() int32       { return int32(r.operation.Errors) }
func (r *serviceMapOperationResolver) P50Ms() float64      { return r.operation.P50Ms }
func (r *serviceMapOperationResolver) P95Ms() float64      { return r.operation.P95Ms }
func (r *serviceMapOperationResolver) P99Ms() float64      { return r.operation.P99Ms }

func (r *serviceMapOperationResolver) TraceSearch() string {
	terms := []string{
		searchTerm("service_name", r.operation.SpanService),
		searchTerm("kind", r.operation.SpanKind),
		searchTerm("name", r.operation.Name),
	}
	for _, attribute := range targetAttributes(r.edge) {
		terms = append(terms, searchTerm("attributes."+attribute[0], attribute[1]))
	}
	return strings.Join(terms, " ")
}

// searchTerm writes key:"value" in the search grammar, where a double-quoted
// JSON string matches the whole value literally.
func searchTerm(key, value string) string {
	var quoted bytes.Buffer
	encoder := json.NewEncoder(&quoted)
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode(value)
	return key + ":" + strings.TrimSuffix(quoted.String(), "\n")
}

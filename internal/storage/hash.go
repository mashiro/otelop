package storage

import (
	"math"
	"strconv"
)

// Value type tags. Prefixing every hashed value with a tag (rather than
// relying on the raw bytes alone) keeps e.g. the string "3" and the int64 3
// from hashing identically, and keeps a length prefix on variable-length
// values from being confusable with adjacent fields.
const (
	tagNil byte = iota
	tagString
	tagInt64
	tagFloat64
	tagBool
	tagBytes
	tagSlice
	tagMap
	tagUint64
)

// hashResource returns a stable 64-bit key for a resource's attribute set.
//
// This is FNV-1a over a canonical (sorted-key) encoding rather than
// hash/maphash, which is what the old store package seriesKey used. maphash
// reseeds every process start, which is fine for a purely in-memory cache but
// wrong here: resource_hash and series_key are DuckDB primary keys that must
// resolve to the same dimension row across restarts of the same database
// file, so the hash function itself must be deterministic across processes.
func hashResource(schemaURL string, droppedAttributesCount uint32, attrsRaw []byte) uint64 {
	h := fnvOffset64
	// Keep pre-schema-URL hashes stable for the overwhelmingly common empty
	// value while still separating resources that declare a schema.
	if schemaURL != "" {
		h.str(schemaURL)
	}
	h.droppedCount(droppedAttributesCount)
	h.bytes(attrsRaw)
	return uint64(h)
}

type metricScopeIdentity struct {
	SchemaURL              string
	Name                   string
	Version                string
	DroppedAttributesCount uint32
	Attributes             map[string]any
	AttributesRaw          []byte
}

type metricSeriesIdentity struct {
	ResourceHash  uint64
	Scope         metricScopeIdentity
	MetricName    string
	MetricType    string
	NumberKind    string
	Unit          string
	Temporality   string
	IsMonotonic   bool
	AttributesRaw []byte
}

// hashSeries returns a stable 64-bit key for one metric series. Resource and
// instrumentation-scope identity are included because equal metric names and
// point attributes from different producers are independent OTLP series.
func hashSeries(identity metricSeriesIdentity) uint64 {
	h := fnvOffset64
	h.number(tagUint64, identity.ResourceHash)
	h.str(identity.Scope.SchemaURL)
	h.str(identity.Scope.Name)
	h.str(identity.Scope.Version)
	h.droppedCount(identity.Scope.DroppedAttributesCount)
	h.bytes(identity.Scope.AttributesRaw)
	h.str(identity.MetricName)
	h.str(identity.MetricType)
	h.str(identity.NumberKind)
	h.str(identity.Unit)
	h.str(identity.Temporality)
	h.add(tagBool)
	if identity.IsMonotonic {
		h.add(1)
	} else {
		h.add(0)
	}
	h.bytes(identity.AttributesRaw)
	return uint64(h)
}

func histogramLayoutHash(kind string, explicitBounds []float64, scale *int32, zeroThreshold *float64) uint64 {
	h := fnvOffset64
	h.str(kind)
	h.word(uint64(len(explicitBounds)))
	for _, bound := range explicitBounds {
		h.number(tagFloat64, math.Float64bits(bound))
	}
	if scale == nil {
		h.add(tagNil)
	} else {
		h.number(tagInt64, uint64(int64(*scale)))
	}
	if zeroThreshold == nil {
		h.add(tagNil)
	} else {
		h.number(tagFloat64, math.Float64bits(*zeroThreshold))
	}
	return uint64(h)
}

// keyHash streams the persisted FNV-1a encoding without passing temporary
// slices through hash.Hash for every tag, length and numeric field.
type keyHash uint64

const fnvOffset64 keyHash = 14695981039346656037

func (h *keyHash) add(b byte) {
	const prime64 = 1099511628211
	*h = (*h ^ keyHash(b)) * prime64
}

// Lengths and numeric values are stored little-endian.
func (h *keyHash) word(v uint64) {
	state := *h
	for range 8 {
		state.add(byte(v))
		v >>= 8
	}
	*h = state
}

func (h *keyHash) number(tag byte, v uint64) {
	h.add(tag)
	h.word(v)
}

func (h *keyHash) str(s string) {
	h.number(tagString, uint64(len(s)))
	state := *h
	for i := 0; i < len(s); i++ {
		state.add(s[i])
	}
	*h = state
}

func (h *keyHash) bytes(data []byte) {
	h.number(tagBytes, uint64(len(data)))
	state := *h
	for _, b := range data {
		state.add(b)
	}
	*h = state
}

// Earlier versions encoded nonzero dropped counts as decimal strings.
func (h *keyHash) droppedCount(count uint32) {
	if count != 0 {
		var buf [10]byte
		h.str(string(strconv.AppendUint(buf[:0], uint64(count), 10)))
	}
}

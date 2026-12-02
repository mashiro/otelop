package graphql

import (
	"testing"
	"time"

	"github.com/mashiro/otelop/internal/storage"
)

func TestSweepTimestampsAreUTC(t *testing.T) {
	local := time.Date(2026, 8, 2, 15, 7, 0, 0, time.FixedZone("JST", 9*60*60))
	want := "2026-08-02T06:07:00Z"

	status := &StorageStatusResolver{nextSweepAt: local, hasNextSweepAt: true}
	if got := status.NextSweepAt().Format(time.RFC3339); got != want {
		t.Errorf("nextSweepAt = %s, want %s", got, want)
	}
	sweep := &SweepResultResolver{result: storage.SweepResult{StartedAt: local}}
	if got := sweep.StartedAt().Format(time.RFC3339); got != want {
		t.Errorf("lastSweep.startedAt = %s, want %s", got, want)
	}
}

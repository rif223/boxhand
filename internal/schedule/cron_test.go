package schedule

import (
	"testing"
	"time"
)

func TestCron(t *testing.T) {
	at := func(s string) time.Time {
		v, err := time.ParseInLocation("2006-01-02 15:04", s, time.Local)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	cases := []struct {
		expr string
		t    string
		want bool
	}{
		{"* * * * *", "2026-11-16 10:07", true},
		{"*/15 * * * *", "2026-11-16 10:30", true},
		{"*/15 * * * *", "2026-11-16 10:31", false},
		{"5/15 * * * *", "2026-11-16 10:20", true},
		{"0 9-17 * * 1-5", "2026-11-16 12:00", true},  // Monday
		{"0 9-17 * * 1-5", "2026-11-15 12:00", false}, // Sunday
		{"0 0 * * 7", "2026-11-15 00:00", true},       // 7 = Sunday
		{"30 2 1 * *", "2026-12-01 02:30", true},
		{"0,30 * * * *", "2026-11-16 10:30", true},
		{"@daily", "2026-11-16 00:00", true},
		{"@hourly", "2026-11-16 10:01", false},
		{"0 0 13 * 5", "2026-11-13 00:00", true}, // day 13 or Friday
		{"0 0 13 * 5", "2026-11-20 00:00", true}, // Friday
		{"0 0 13 * 5", "2026-11-19 00:00", false},
	}
	for _, c := range cases {
		cr, err := Parse(c.expr)
		if err != nil {
			t.Fatalf("%s: %v", c.expr, err)
		}
		if got := cr.Match(at(c.t)); got != c.want {
			t.Errorf("%s at %s = %v, want %v", c.expr, c.t, got, c.want)
		}
	}
	for _, bad := range []string{"", "* * * *", "60 * * * *", "* 24 * * *", "*/0 * * * *", "5-1 * * * *", "x * * * *"} {
		if _, err := Parse(bad); err == nil {
			t.Errorf("%q: expected an error", bad)
		}
	}
	cr, _ := Parse("0 3 * * *")
	if n := cr.Next(at("2026-11-16 03:00")); !n.Equal(at("2026-11-17 03:00")) {
		t.Errorf("next = %v", n)
	}
}

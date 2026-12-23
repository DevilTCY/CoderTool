package canvas

import (
	"strings"
	"testing"
)

func TestRenderCanvasComponents(t *testing.T) {
	src := `
import { Card, CardBody, CardHeader, H1, Stack, Stat, Table, Text, useHostTheme, useState } from "cursor/canvas";

const rows = [
  ["api", "ok"],
  ["db", "hot"],
];

function Summary({ label }: { label: string }) {
  return <Text tone="secondary">{label}</Text>;
}

export default function Report() {
  const theme = useHostTheme();
  const [title] = useState("Billing");
  return (
    <Stack gap={16} style={{ background: theme.bg.editor, padding: 16 }}>
      <H1>{title}</H1>
      <Summary label="last 7 days" />
      <Stat value={12} label="Checks" tone="danger" />
      <Card>
        <CardHeader trailing={<Text>ready</Text>}>services</CardHeader>
        <CardBody>
          <Table headers={["Name", "Status"]} rows={rows} />
        </CardBody>
      </Card>
    </Stack>
  );
}
`
	got, err := Render(src, "light")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Billing", "last 7 days", "Checks", "services", "api", "ready", "#ffffff"} {
		if !strings.Contains(got.HTML, want) {
			t.Fatalf("missing %q\n%s", want, got.HTML)
		}
	}
	if strings.Contains(got.HTML, "<script") {
		t.Fatal("renderer emitted a script tag")
	}
}

func TestRenderMapAndEscape(t *testing.T) {
	src := `
import { Stack, Text } from "cursor/canvas";
const items = [{ name: "a", value: 1 }, { name: "b", value: 2 }];
export default function Page() {
  return (
    <Stack>
      {items.map(item => (
        <Text key={item.name}>{item.name}: {item.value}</Text>
      ))}
      <Text>{"<script>alert(1)</script>"}</Text>
    </Stack>
  );
}
`
	got, err := Render(src, "dark")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got.HTML, "a: 1") || !strings.Contains(got.HTML, "b: 2") {
		t.Fatalf("map output missing: %s", got.HTML)
	}
	if strings.Contains(got.HTML, "<script>alert") {
		t.Fatalf("script was not escaped: %s", got.HTML)
	}
	if !strings.Contains(got.HTML, "&lt;script&gt;") {
		t.Fatalf("escaped text missing: %s", got.HTML)
	}
	if !strings.Contains(got.HTML, "#0d1117") {
		t.Fatal("dark background missing")
	}
}

func TestRenderChart(t *testing.T) {
	src := `
import { BarChart } from "cursor/canvas";
export default function Page() {
  return <BarChart categories={["Mon", "Tue"]} series={[{ name: "Requests", data: [2, 5], tone: "info" }]} />;
}
`
	got, err := Render(src, "light")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got.HTML, "Mon") || !strings.Contains(got.HTML, "Requests") || !strings.Contains(got.HTML, "<svg") {
		t.Fatalf("chart missing: %s", got.HTML)
	}
}

func TestRejectsEmptyAndOversized(t *testing.T) {
	if _, err := Render("   ", "light"); err == nil {
		t.Fatal("empty file should fail")
	}
	if _, err := Render(strings.Repeat("a", 512*1024+1), "light"); err == nil {
		t.Fatal("large file should fail")
	}
}

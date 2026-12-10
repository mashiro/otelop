import { page } from "vite-plus/test/browser";
import { describe, it, expect } from "vite-plus/test";
import { render } from "vitest-browser-react/pure";
import { Tabs, TabsList, TabsTrigger } from "./tabs";

function classes(el: Element) {
  return new Set(el.className.split(/\s+/).filter(Boolean));
}
describe("TabsList", () => {
  it("defaults to the opaque segmented background", async () => {
    await render(
      <Tabs value="a">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const list = page.getByRole("tablist");
    expect(list.element().dataset.variant).toBe("default");
    expect(classes(list.element())).toContain("bg-muted");
    expect(classes(list.element())).not.toContain("bg-muted/50");
  });
  it("variant=pill renders a transparent, ungapped-from-default list", async () => {
    await render(
      <Tabs value="a">
        <TabsList variant="pill">
          <TabsTrigger value="a" size="lg" tone="trace">
            A
          </TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const list = page.getByRole("tablist");
    expect(list.element().dataset.variant).toBe("pill");
    const cls = classes(list.element());
    expect(cls).toContain("bg-transparent");
    expect(cls).toContain("data-[variant=pill]:rounded-none");
    expect(cls).toContain("data-[variant=pill]:p-0");
    expect(cls).not.toContain("bg-muted");
  });
});
describe("TabsTrigger", () => {
  it("marks the selected trigger data-active and leaves others inactive", async () => {
    await render(
      <Tabs value="a">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsTrigger value="b">B</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const [a, b] = page.getByRole("tab").elements();
    expect(a?.hasAttribute("data-active")).toBe(true);
    expect(b?.hasAttribute("data-active")).toBe(false);
  });
  it("default size keeps the segmented control's active chrome", async () => {
    await render(
      <Tabs value="a">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const cls = classes(page.getByRole("tab").element());
    expect(cls).toContain("rounded-md");
    expect(cls).toContain("data-active:bg-background");
    expect(cls).toContain("data-active:text-foreground");
  });
  it("tone applies the signal color, dropping the default active background", async () => {
    await render(
      <Tabs value="a">
        <TabsList>
          <TabsTrigger value="a" tone="metric">
            A
          </TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const cls = classes(page.getByRole("tab").element());
    expect(cls).toContain("text-sm");
    expect(cls).toContain("data-active:bg-metric/15");
    expect(cls).toContain("data-active:text-metric");
    expect(cls).not.toContain("data-active:bg-background");
    expect(cls).not.toContain("data-active:shadow-glow");
  });
  it("size=lg + tone renders the nav pill chrome, dropping the default active background", async () => {
    await render(
      <Tabs value="a">
        <TabsList variant="pill">
          <TabsTrigger value="a" size="lg" tone="trace">
            A
          </TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const cls = classes(page.getByRole("tab").element());
    expect(cls).toContain("rounded-md");
    expect(cls).toContain("px-3");
    expect(cls).toContain("py-1");
    expect(cls).toContain("data-active:bg-trace/15");
    expect(cls).toContain("data-active:text-trace");
    expect(cls).not.toContain("data-active:bg-background");
  });
});
describe("Tabs orientation", () => {
  it("passes a vertical orientation through to the tablist and its tabs", async () => {
    await render(
      <Tabs defaultValue="a" orientation="vertical">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    await expect
      .poll(() => page.getByRole("tablist").element().getAttribute("aria-orientation"))
      .toBe("vertical");
    await expect
      .poll(() => page.getByRole("tab", { name: "A" }).element().getAttribute("data-orientation"))
      .toBe("vertical");
  });
});
describe("TabsTrigger tones", () => {
  it.each(["trace", "metric", "log", "summary"] as const)(
    "%s tints the active tab and its hover instead of turning it white",
    async (tone) => {
      await render(
        <Tabs value="a">
          <TabsList variant="pill">
            <TabsTrigger value="a" size="lg" tone={tone}>
              A
            </TabsTrigger>
          </TabsList>
        </Tabs>,
      );
      const cls = classes(page.getByRole("tab").element());
      expect(cls).toContain(`data-active:text-${tone}`);
      expect(cls).toContain(`hover:text-${tone}`);
      expect(cls).toContain(`dark:hover:text-${tone}`);
      expect(cls).not.toContain("hover:text-foreground");
      expect(cls).not.toContain("dark:hover:text-foreground");
    },
  );
});

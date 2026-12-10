import type { BrowserCommand } from "vite-plus/test/node";
import type {} from "vite-plus/test/browser-playwright";

export type PointerStep =
  | { type: "move"; x: number; y: number }
  | { type: "down" | "up" | "cancel" }
  | { type: "wheel"; deltaY: number };

// Browser Mode has click/drag APIs; this covers drags that reverse direction
// or release outside the source element while retaining native pointer capture.
export const pointer: BrowserCommand<[selector: string, steps: PointerStep[]], void> = async (
  { page, iframe },
  selector,
  steps,
) => {
  const target = iframe.locator(selector);
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error(`No bounding box for ${selector}`);
  try {
    for (const step of steps) {
      if (step.type === "move") await page.mouse.move(box.x + step.x, box.y + step.y);
      else if (step.type === "wheel") await page.mouse.wheel(0, step.deltaY);
      else if (step.type === "cancel") {
        // The driver cannot cancel a mouse pointer; inject only this OS edge
        // event, between otherwise native pointer down/move/up events.
        await target.evaluate((element) =>
          element.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 })),
        );
      } else if (step.type === "down") await page.mouse.down();
      else await page.mouse.up();
    }
  } finally {
    await page.mouse.up();
  }
};

declare module "vite-plus/test/browser" {
  interface BrowserCommands {
    pointer(selector: string, steps: PointerStep[]): Promise<void>;
  }
}

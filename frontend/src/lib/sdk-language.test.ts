import { describe, expect, it } from "vite-plus/test";
import { sdkLanguageLabel } from "./sdk-language";

describe("sdkLanguageLabel", () => {
  it.each([
    ["go", "Go"],
    ["java", "Java"],
    ["nodejs", "Node.js"],
    ["dotnet", ".NET"],
    ["webjs", "Browser JS"],
    ["elixir", "elixir"],
    [null, "—"],
  ])("labels %s as %s", (language, label) => {
    expect(sdkLanguageLabel(language)).toBe(label);
  });
});

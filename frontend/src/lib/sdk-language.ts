// Display names for the telemetry.sdk.language resource attribute values.
const LABELS: Record<string, string> = {
  cpp: "C++",
  dotnet: ".NET",
  erlang: "Erlang",
  go: "Go",
  java: "Java",
  nodejs: "Node.js",
  php: "PHP",
  python: "Python",
  ruby: "Ruby",
  rust: "Rust",
  swift: "Swift",
  webjs: "Browser JS",
};

export function sdkLanguageLabel(language: string | null | undefined): string {
  if (!language) return "—";
  return LABELS[language] ?? language;
}

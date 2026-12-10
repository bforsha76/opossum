const fs = require("node:fs");
const ts = require("typescript");

const path =
  "src/app/knowledge/KnowledgeClient.tsx";

const source =
  fs.readFileSync(path, "utf8");

const parsed = ts.createSourceFile(
  path,
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);

console.log(
  "TypeScript version:",
  ts.version
);

console.log(
  "Source bytes:",
  Buffer.byteLength(source, "utf8")
);

console.log(
  "Syntax diagnostics:",
  parsed.parseDiagnostics.length
);

if (parsed.parseDiagnostics.length > 0) {

  for (const diagnostic of parsed.parseDiagnostics) {

    const position =
      parsed.getLineAndCharacterOfPosition(
        diagnostic.start ?? 0
      );

    console.error(
      `Line ${position.line + 1}, ` +
      `Column ${position.character + 1}: ` +
      ts.flattenDiagnosticMessageText(
        diagnostic.messageText,
        "\n"
      )
    );

  }

  process.exitCode = 1;

} else {

  console.log(
    "PASS: Knowledge TSX syntax validation."
  );

}
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const source = readFileSync(new URL("../worker.ts", import.meta.url), "utf8");
const result = ts.transpileModule(source, {
  reportDiagnostics: true,
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022
  }
});
const errors = (result.diagnostics || []).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
if (errors.length) {
  const host = {
    getCurrentDirectory: process.cwd,
    getCanonicalFileName: (fileName) => fileName,
    getNewLine: () => "\n"
  };
  process.stderr.write(ts.formatDiagnosticsWithColorAndContext(errors, host));
  process.exitCode = 1;
} else {
  console.log("Worker TypeScript syntax/transpile passed.");
}

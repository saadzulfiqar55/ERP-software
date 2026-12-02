import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC_ROOT = path.join(APP_ROOT, "src");
const require = createRequire(path.join(APP_ROOT, "package.json"));
const ts = require("typescript");

function tryResolveTs(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) {
      return pathToFileURL(c).href;
    }
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/headers" || specifier === "next/server") {
    return {
      shortCircuit: true,
      url: "data:text/javascript,export const cookies = async () => ({ get: () => undefined }); export const headers = async () => new Headers(); export const NextResponse = { json: (b, i) => ({ body: b, status: i?.status || 200 }) };",
    };
  }
  if (specifier.startsWith("@/")) {
    const target = path.join(SRC_ROOT, specifier.slice(2));
    const found = tryResolveTs(target);
    if (found) return { shortCircuit: true, url: found };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    const target = path.resolve(parentDir, specifier);
    const found = tryResolveTs(target);
    if (found) return { shortCircuit: true, url: found };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
    const filePath = fileURLToPath(url);
    const raw = fs.readFileSync(filePath, "utf8");
    const out = ts.transpileModule(raw, {
      fileName: filePath,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    return { shortCircuit: true, format: "module", source: out.outputText };
  }
  return nextLoad(url, context);
}

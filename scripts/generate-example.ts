import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { runGeneration } from "../lib/pipeline/generate";

async function main() {
  process.env.AI_PROVIDER_MODE = "mock";

  const requestPath = path.join(process.cwd(), "examples", "request.sample.json");
  const request = JSON.parse(await readFile(requestPath, "utf8"));
  const response = await runGeneration(request);

  const outputDir = path.join(process.cwd(), "examples", "output");
  await mkdir(outputDir, { recursive: true });

  const sourceDir = path.join(process.cwd(), "artifacts", response.taskId);
  await cp(sourceDir, outputDir, { recursive: true, force: true });
  await writeFile(path.join(outputDir, "response.json"), JSON.stringify(response, null, 2), "utf8");

  console.log(`Example generated at ${outputDir}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

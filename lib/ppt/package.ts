import { readFile, writeFile } from "node:fs/promises";

function normalizePartName(partName: string) {
  return partName.replace(/^\/+/, "").replace(/\\/g, "/");
}

const OVERRIDE_TAG_RE = /<Override\b[^>]*PartName="([^"]+)"[^>]*\/>/g;

export function pruneMissingOverrideParts(contentTypesXml: string, existingEntries: Set<string>) {
  return contentTypesXml.replace(OVERRIDE_TAG_RE, (tag, partName: string) => {
    return existingEntries.has(normalizePartName(partName)) ? tag : "";
  });
}

export async function repairPptxPackage(targetPath: string) {
  const [{ default: JSZip }] = await Promise.all([import("jszip")]);
  const buffer = await readFile(targetPath);
  const zip = await JSZip.loadAsync(buffer);
  const contentTypesFile = zip.file("[Content_Types].xml");
  if (!contentTypesFile) {
    return;
  }

  const contentTypesXml = await contentTypesFile.async("string");
  const existingEntries = new Set(
    Object.keys(zip.files)
      .filter((entry) => !entry.endsWith("/"))
      .map((entry) => normalizePartName(entry)),
  );
  const repairedContentTypesXml = pruneMissingOverrideParts(contentTypesXml, existingEntries);

  if (repairedContentTypesXml === contentTypesXml) {
    return;
  }

  zip.file("[Content_Types].xml", repairedContentTypesXml);
  const output = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
  });
  await writeFile(targetPath, output);
}

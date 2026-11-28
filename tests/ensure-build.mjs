import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const buildIdPath = path.resolve(".next/BUILD_ID");

if (!fs.existsSync(buildIdPath)) {
  console.log("[pretest] No production build found in .next/BUILD_ID — running `npm run build`...");
  execSync("npm run build", { stdio: "inherit" });
}

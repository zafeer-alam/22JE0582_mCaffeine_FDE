import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";

export interface TestServerHandle {
  baseUrl: string;
  stop: () => Promise<void>;
}

/**
 * Resolves the integration-test account password from SEED_DEFAULT_PASSWORD
 * in process.env or local .env (never hardcoded in source control).
 */
export function getTestUserPassword(): string {
  if (process.env.SEED_DEFAULT_PASSWORD) {
    return process.env.SEED_DEFAULT_PASSWORD;
  }
  const envPath = path.resolve(process.cwd(), ".env");
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    const match = lines.find((l) => l.startsWith("SEED_DEFAULT_PASSWORD="));
    if (match) {
      const value = match
        .slice("SEED_DEFAULT_PASSWORD=".length)
        .trim()
        .replace(/^["']|["']$/g, "");
      if (value) return value;
    }
  }
  throw new Error(
    "Missing SEED_DEFAULT_PASSWORD environment variable for integration tests. Set it in .env or the shell environment."
  );
}

async function isReachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/login`, { signal: AbortSignal.timeout(2000) });
    return res.status === 200;
  } catch {
    return false;
  }
}

/**
 * Starts a dedicated Next.js production server on `127.0.0.1:<port>` for integration tests.
 * - Reuses TEST_BASE_URL if explicitly provided.
 * - Verifies .next/BUILD_ID exists before spawning `next start`.
 * - Fails fast with stderr output if the child process exits prematurely.
 * - Polls GET /login until ready and shuts down cleanly on stop().
 */
export async function startTestServer(
  port: number,
  timeoutMs = 30000
): Promise<TestServerHandle> {
  if (process.env.TEST_BASE_URL) {
    const baseUrl = process.env.TEST_BASE_URL.replace(/\/+$/, "");
    if (!(await isReachable(baseUrl))) {
      throw new Error(`TEST_BASE_URL (${baseUrl}) is not reachable.`);
    }
    return { baseUrl, stop: async () => {} };
  }

  if (!fs.existsSync(path.resolve(".next/BUILD_ID"))) {
    throw new Error(
      "Missing production build (.next/BUILD_ID). Run `npm run build` before starting integration test servers."
    );
  }

  const baseUrl = `http://127.0.0.1:${port}`;
  let dbUrl = process.env.DATABASE_URL;
  if (dbUrl && !dbUrl.includes("connect_timeout=")) {
    dbUrl += dbUrl.includes("?") ? "&connect_timeout=30" : "?connect_timeout=30";
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    ...(dbUrl ? { DATABASE_URL: dbUrl } : {}),
  };

  let exited = false;
  let exitCode: number | null = null;
  let stderrBuf = "";

  const child: ChildProcess = spawn(
    "node",
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      String(port),
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env,
    }
  );

  child.stderr?.on("data", (chunk: Buffer) => {
    stderrBuf += chunk.toString();
  });

  child.on("exit", (code) => {
    exited = true;
    exitCode = code;
  });

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (exited) {
      throw new Error(
        `Next.js test server on port ${port} exited prematurely with code ${exitCode}.\n${stderrBuf.slice(0, 600)}`
      );
    }
    if (await isReachable(baseUrl)) {
      return {
        baseUrl,
        stop: async () => {
          if (exited) return;
          child.kill("SIGTERM");
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              if (!exited) child.kill("SIGKILL");
              resolve();
            }, 3000);
            child.once("exit", () => {
              clearTimeout(timer);
              resolve();
            });
          });
        },
      };
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  child.kill("SIGKILL");
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for Next.js on ${baseUrl}.\n${stderrBuf.slice(0, 600)}`
  );
}

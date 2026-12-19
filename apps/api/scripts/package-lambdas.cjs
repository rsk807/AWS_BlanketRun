// Lays out each bundle the way the Lambda Node.js runtime documents:
// dist/lambda/<name>/index.js (CommonJS, no package.json), handler "index.handler".
const fs = require("node:fs");
const path = require("node:path");

const dist = path.join(__dirname, "..", "dist");
for (const name of ["http-api", "auth-api", "cold-wave-scheduled", "release-expired-holds", "events-publisher"]) {
  const dir = path.join(dist, "lambda", name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(dist, `${name}.cjs`), path.join(dir, "index.js"));
}

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    ".."
);

const standalone = path.join(root, ".next", "standalone");

if (!fs.existsSync(path.join(standalone, "server.js"))) {
    throw new Error("Standalone server not found. Run the production build first.");
}

function verifyFiles(source, target) {
    let count = 0;

    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
        const from = path.join(source, entry.name);
        const to = path.join(target, entry.name);

        if (entry.isDirectory()) {
            count += verifyFiles(from, to);
        } else if (entry.isFile()) {
            if (!fs.existsSync(to) ||
                !fs.readFileSync(from).equals(fs.readFileSync(to))) {
                throw new Error("Asset verification failed: " + to);
            }

            count++;
        } else {
            throw new Error("Unsupported asset entry: " + from);
        }
    }

    return count;
}

for (const folder of [".next/static", "public"]) {
    const source = path.join(root, folder);
    const target = path.join(standalone, folder);

    if (!fs.existsSync(source)) {
        throw new Error("Asset source directory missing: " + source);
    }

    fs.mkdirSync(target, { recursive: true });

    fs.cpSync(source, target, {
        recursive: true,
        force: true
    });

    const count = verifyFiles(source, target);

    console.log(`PASS: ${folder} packaged and verified (${count} files).`);
}

console.log("PASS: OPOSSUM standalone packaging complete.");

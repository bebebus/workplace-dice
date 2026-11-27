import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

test("public bundle has zero external http(s) asset references", () => {
  for (const file of ["index.html", "style.css", "app.js", "dice-core.js", "audio.js", "haptics.js", "sw.js"]) {
    const content = fs.readFileSync(path.join(root, "public", file), "utf8");
    assert.doesNotMatch(content, /https?:\/\//i, `${file} must not reference external URLs`);
  }
});

test("required static assets and PNG icon exist", () => {
  const png = fs.readFileSync(path.join(root, "public", "icon.png"));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(fs.existsSync(path.join(root, "public", "icon.svg")));
  assert.ok(fs.existsSync(path.join(root, "public", "sw.js")));
});

test("nginx.conf allows cross-origin iframe embedding and avoids stale SW/HTML cache", () => {
  const conf = fs.readFileSync(path.join(root, "nginx.conf"), "utf8");
  assert.doesNotMatch(conf, /X-Frame-Options\s+"?(DENY|SAMEORIGIN)/i);
  assert.match(conf, /location\s*=\s*\/sw\.js/);
  assert.match(conf, /location\s*=\s*\/index\.html/);
  assert.match(conf, /no-cache,\s*no-store,\s*must-revalidate/i);
  assert.match(conf, /X-Content-Type-Options\s+"nosniff"/i);
  assert.match(conf, /Referrer-Policy\s+"no-referrer"/i);
  assert.match(conf, /gzip\s+on\s*;/i);
});

test("Dockerfile copies public static files into nginx html root", () => {
  const df = fs.readFileSync(path.join(root, "Dockerfile"), "utf8");
  assert.match(df, /FROM\s+nginx:/i);
  assert.match(df, /COPY\s+public\//);
  assert.match(df, /COPY\s+nginx\.conf/);
});

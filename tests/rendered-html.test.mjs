import assert from "node:assert/strict";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html", host: "localhost" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the finished connection pool lab", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Connection Pool Lab — Telemetry\.sh<\/title>/i);
  assert.match(html, /THE DATABASE/);
  assert.match(html, /THE POOL ISN’T/);
  assert.match(html, /Ship the default/);
  assert.match(html, /Bound \+ reclaim/);
  assert.match(html, /TRACE THE WAIT/);
  assert.match(html, /pool_wait_ms/);
  assert.doesNotMatch(html, /Your site is taking shape|SkeletonPreview/);
});

test("exposes the bespoke social card metadata", async () => {
  const response = await render();
  const html = await response.text();
  assert.match(html, /property="og:image"/i);
  assert.match(html, /\/og\.png/i);
  assert.match(html, /name="twitter:card" content="summary_large_image"/i);
});

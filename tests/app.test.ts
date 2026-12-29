import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

process.env.NODE_ENV = "test";
process.env.CONTENT_FILE = `/tmp/tatababa-test-content-${process.pid}.json`;

const { default: app } = await import("../src/index.js");
let server: Server;
let baseUrl = "";

before(() => {
  server = app.listen(0);
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

test("首页以个人介绍开篇，产品、游戏和阅读入口可用", async () => {
  const response = await fetch(`${baseUrl}/`);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /<h1>在 AI 时代，[\s\S]*?做真实的自己[\s\S]*?<\/h1>[\s\S]*?id="products"[\s\S]*?href="\/newyear-sheep"/);
  for (const id of ["products", "parenting-detail", "career-detail", "life-detail"]) {
    assert.ok(html.includes(`href="#${id}"`));
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.match(html, /family-tree-thumb\.svg[\s\S]*?voiceover-thumb\.svg/);
  assert.match(html, /技术转 PD[\s\S]*?产品经理[\s\S]*?大厂晋升系列[\s\S]*?查看完整系列/);
  assert.equal(html.match(/大厂晋升系列/g)?.length, 1);
  for (const channel of ["video", "wechat", "apk"]) {
    assert.ok(html.includes(`data-channel="${channel}"`));
    assert.ok(html.includes(`data-qr="${channel}"`));
  }
});

test("小羊产品页提供扫码及可直接下载的安装包", async () => {
  const response = await fetch(`${baseUrl}/newyear-sheep`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<h1>新年小羊<\/h1>/);
  assert.match(html, /sheep-download\.png/);
  const href = html.match(/href="(\/downloads\/[^"]+\.apk)" download/)?.[1];
  assert.ok(href);
  const file = await fetch(baseUrl + href, { headers: { Range: "bytes=0-3" } });
  assert.equal(file.status, 206);
  assert.match(file.headers.get("content-disposition") ?? "", /attachment/);
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [80, 75, 3, 4]);
});

test("后台接口拒绝未登录访问", async () => {
  const response = await fetch(`${baseUrl}/api/admin/content`);
  assert.equal(response.status, 401);
});

test("本地管理员可以登录、读取并保存内容", async () => {
  const loginResponse = await fetch(`${baseUrl}/admin/login`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: "admin", password: "tatababa-local" })
  });
  assert.equal(loginResponse.status, 302);
  const cookie = loginResponse.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie);

  const adminResponse = await fetch(`${baseUrl}/admin`, { headers: { Cookie: cookie } });
  const adminHtml = await adminResponse.text();
  assert.equal(adminResponse.status, 200);
  const csrfToken = adminHtml.match(/name="csrf-token" content="([^"]+)"/)?.[1];
  assert.ok(csrfToken);

  const contentResponse = await fetch(`${baseUrl}/api/admin/content`, { headers: { Cookie: cookie } });
  const content = await contentResponse.json();
  assert.equal(contentResponse.status, 200);

  const rejectedResponse = await fetch(`${baseUrl}/api/admin/content`, {
    method: "PUT",
    headers: { Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": "invalid" },
    body: JSON.stringify(content)
  });
  assert.equal(rejectedResponse.status, 403);

  const saveResponse = await fetch(`${baseUrl}/api/admin/content`, {
    method: "PUT",
    headers: { Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(content)
  });
  const saved = await saveResponse.json();
  assert.equal(saveResponse.status, 200);
  assert.equal(saved.ok, true);
});

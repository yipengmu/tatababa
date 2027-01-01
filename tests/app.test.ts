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
  assert.match(html, /dao-book\.webp[\s\S]*?family-tree-grandpa-v2\.webp[\s\S]*?voiceover-story\.webp[\s\S]*?sheep-story\.jpg/);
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
  assert.match(html, /sheep-android\.png/);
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

test("产品介绍与直达入口并存，提词器单独下载，旧小羊二维码仍可用", async () => {
  const home = await (await fetch(baseUrl)).text();
  for (const [slug, title, action] of [
    ["voiceover", "口播搭档", "/downloads/voiceover-1.0.apk"],
    ["daodejing", "道德经", "https://dao.tatababa.top/read/8"],
    ["family-tree", "谱里", "https://tree.tatababa.top/app/demo"]
  ] as const) {
    assert.ok(home.includes('href="/' + slug + '"'));
    const response = await fetch(baseUrl + "/" + slug);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes("<h1>" + title + "</h1>"));
    assert.ok(html.includes('href="' + action + '"'));
    assert.doesNotMatch(html, /debug|newyear-sheep/i);
    if (slug === "voiceover") {
      assert.match(html, /voiceover-android\.png/);
      const download = await fetch(baseUrl + action, { headers: { Range: "bytes=0-3" } });
      assert.equal(download.status, 206);
      assert.match(download.headers.get("content-disposition") || "", /attachment/);
      assert.deepEqual([...new Uint8Array(await download.arrayBuffer())], [80, 75, 3, 4]);
    }
  }
  assert.doesNotMatch(home, /debug/i);
  assert.doesNotMatch(await (await fetch(baseUrl + "/newyear-sheep")).text(), /debug/i);
  const legacy = await fetch(baseUrl + "/downloads/newyear-sheep-0.9.2-debug.apk", { redirect: "manual" });
  assert.equal(legacy.headers.get("location"), "/downloads/newyear-sheep-0.9.2.apk");
});

test("首页推荐 YearCut，介绍页提供双端试用版和 Skill", async () => {
  const home = await fetch(baseUrl + "/").then(response => response.text());
  assert.match(home, /class="intro wrap"[\s\S]*?id="products"[\s\S]*?id="yearcut"[\s\S]*?href="\/yearcut"/);
  const response = await fetch(baseUrl + "/yearcut");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<h1 id="yearcut-title">YearCut<\/h1>/);
  assert.match(html, /尚未签名.*未经 Apple 开发者签名和公证/);
  assert.doesNotMatch(html, /暂未提供独立桌面安装包/);
  for (const platform of ["Windows-0.2.0-x64", "Mac-0.2.0-arm64"]) {
    const path = "/downloads/YearCut-" + platform + ".zip";
    assert.ok(html.includes('href="' + path + '" download'));
    const file = await fetch(baseUrl + path, { headers: { Range: "bytes=0-3" } });
    assert.equal(file.status, 206);
    assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [80, 75, 3, 4]);
  }
  assert.match(html, /id="yc-copy"[^>]*>复制给 Agent 的指令/);
  assert.match(html, /id="yc-prompt">请下载 https?:\/\/[^\s]+\/downloads\/YearCut-Skill-0\.1\.1\.zip.*yearcut\/SKILL\.md.*scripts\/start\.py --setup --demo --open.*先别扫描私人相册/);
  assert.match(html, /href="\/downloads\/YearCut-Skill-0\.1\.1\.zip" download/);
  assert.match(html, /如果我附上了 ZIP，请直接使用附件/);
  assert.match(html, /试完示例，换成你的一年/);
  assert.match(html, /yearcut-studio-010\.jpg/);
  assert.equal(home.match(/<video id="family-film"/g)?.length, 1);
  assert.match(home, /href="\/yearcut#studio"[\s\S]*?class="yc-scenes"[\s\S]*?class="catalogue"/);
  assert.match(html, /<video[^>]+playsinline[^>]+preload="none"/);
  const movie = html.match(/src="(\/media\/yearcut\/[^"]+\.mp4)"/)?.[1];
  assert.ok(movie);
  const clip = await fetch(baseUrl + movie, { headers: { Range: "bytes=0-11" } });
  assert.equal(clip.status, 206);
  assert.equal(clip.headers.get("content-type"), "video/mp4");
  assert.equal(Buffer.from(await clip.arrayBuffer()).toString("ascii", 4, 8), "ftyp");
  const archive = await fetch(baseUrl + "/downloads/YearCut-Skill-0.1.1.zip");
  assert.equal(archive.status, 200);
  assert.deepEqual([...new Uint8Array(await archive.arrayBuffer()).slice(0, 4)], [80, 75, 3, 4]);
});

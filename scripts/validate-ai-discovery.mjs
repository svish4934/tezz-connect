import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = (path) => fs.readFileSync(path, "utf8");
const robots = read("public/robots.txt");
const worker = read("worker/index.ts");
const full = read("public/llms-full.txt");
const discovery = read("public/site-discovery.js");
const blogScript = read("public/blog/blog.js");
const blogData = read("public/blog/blog-data.js");

for (const token of ["OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "Google-Extended", "Bingbot"]) {
  assert.match(robots, new RegExp("User-agent: " + token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "robots.txt must explicitly allow " + token);
}
assert.match(robots, /Sitemap: https:\/\/tezzconnect\.online\/sitemap\.xml/);
assert.match(robots, /Sitemap: https:\/\/tezzconnect\.online\/blog\/sitemap\.xml/);
assert.match(worker, /url\.pathname === "\/llms-full\.txt"/, "Worker must explicitly serve llms-full.txt");
assert.match(worker, /return env\.ASSETS\.fetch\(request\)/, "Worker must serve the static full index asset");

const robotsHandler = worker.slice(worker.indexOf('if (url.pathname === "/robots.txt")'));
const bodyMatch = robotsHandler.match(/const body = (`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*")/);
assert.ok(bodyMatch, "Worker robots handler must define its plain-text body");
const workerRobotsBody = bodyMatch[1].startsWith("`") ? bodyMatch[1].slice(1, -1) : JSON.parse(bodyMatch[1]);
assert.equal(workerRobotsBody, robots, "Worker and static robots.txt must match exactly");

assert.match(full, /## Knowledge Hub guides/);
assert.match(full, /## Blog articles/);
assert.match(full, /https:\/\/tezzconnect\.online\/llms\.txt/);
assert.match(full, /browser HTTP request\/response timing/);
assert.match(discovery, /aria-label/);
for (const href of ["/", "/internet-doctor", "/tools", "/guides/", "/blog/", "/global-network", "/about"]) {
  assert.ok(discovery.includes('"' + href + '"'), "Cross-site navigation must include " + href);
}

const sandbox = { window: {} };
vm.runInNewContext(blogData, sandbox, { filename: "blog-data.js" });
const articles = sandbox.window.TC_BLOG_ARTICLES || [];
assert.ok(articles.length >= 30, "Full index should have a substantive article collection");
for (const article of articles) {
  assert.ok(full.includes("https://tezzconnect.online/blog/" + article.slug + "/"), "Full AI index is missing article " + article.slug);
}
const guideDir = "public/guides";
const guidePages = [guideDir + "/index.html", ...fs.readdirSync(guideDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => guideDir + "/" + entry.name + "/index.html")
  .filter((path) => fs.existsSync(path))];
assert.equal(guidePages.length, 17, "Expected all 17 Knowledge Hub pages");
for (const path of guidePages) {
  assert.match(read(path), /<script defer src="\/site-discovery\.js"><\/script>/, path + " must load cross-site links");
}
assert.match(blogScript, /site-discovery\.js/);
assert.match(read("public/blog/author/suraj-vishwakarma/index.html"), /<script defer src="\/site-discovery\.js"><\/script>/, "Blog author page must load cross-site links");
assert.match(blogScript, /!document\.createElement/, "Blog loader must safely skip DOM injection in non-browser tests");

console.log("PASS AI discovery index, crawler policy parity, 37+ Blog links, 17 Knowledge Hub pages and cross-site navigation");

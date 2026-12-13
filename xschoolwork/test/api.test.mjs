// public/js/api.js 浏览器行为单元测试（vm 模拟 window/document/localStorage/fetch）
// 运行：node test/api.test.mjs  （或 npm test）
import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert";
import { fileURLToPath } from "node:url";

const API_JS = fileURLToPath(new URL("../public/js/api.js", import.meta.url));
const src = fs.readFileSync(API_JS, "utf8");

function makeContext(fetchImpl) {
    const ls = new Map();
    const ss = new Map();
    const ctx = {
        console,
        URL,
        Response,
        location: { href: "https://xsw.caldson.us.ci/index.html", host: "xsw.caldson.us.ci", protocol: "https:" },
        document: { querySelector: () => null },
        localStorage: {
            getItem: (k) => (ls.has(k) ? ls.get(k) : null),
            setItem: (k, v) => ls.set(k, String(v)),
            removeItem: (k) => ls.delete(k),
        },
        sessionStorage: {
            getItem: (k) => (ss.has(k) ? ss.get(k) : null),
            setItem: (k, v) => ss.set(k, String(v)),
            removeItem: (k) => ss.delete(k),
        },
        fetch: fetchImpl,
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(src, ctx);
    return ctx;
}

let pass = 0;
const failures = [];
async function test(name, fn) {
    try {
        await fn();
        pass++;
        console.log("PASS  " + name);
    } catch (e) {
        failures.push(name);
        console.log("FAIL  " + name + "\n      " + (e && e.message ? e.message : e));
    }
}

const calls = [];
const okFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ ok: true, name: "alice", token: "t1" }), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
    });
};

const ctx = makeContext(okFetch);

await test("默认 API 基础地址为同源 /api", async () => {
    assert.equal(ctx.apiBase(), "/api");
});

await test("api('/login') 实际请求 /api/login（POST + JSON + Authorization）", async () => {
    calls.length = 0;
    ctx.setToken("tok-123");
    const r = await ctx.api("/login", { name: "alice", password: "pw" });
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/login");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.body, JSON.stringify({ name: "alice", password: "pw" }));
    assert.match(calls[0].init.headers["Content-Type"], /application\/json/);
    assert.equal(calls[0].init.headers.Authorization, "Bearer tok-123");
});

await test("apiUrl('/login') 解析为绝对地址 https://xsw.caldson.us.ci/api/login", async () => {
    assert.equal(ctx.apiUrl("/login"), "https://xsw.caldson.us.ci/api/login");
});

await test("wsUrl('/voice/ws') 走同源 /api 前缀并升级为 wss", async () => {
    const u = ctx.wsUrl("/voice/ws");
    assert.equal(u, "wss://xsw.caldson.us.ci/api/voice/ws");
});

await test("token 存取：setToken/getToken，setToken('') 清除", async () => {
    ctx.setToken("abc");
    assert.equal(ctx.getToken(), "abc");
    ctx.setToken("");
    assert.equal(ctx.getToken(), "");
});

await test("clearAuth() 同时清掉 token 与本地用户名（退出登录用）", async () => {
    ctx.setToken("t-123");
    ctx.setUserName("alice");
    assert.equal(ctx.getToken(), "t-123");
    assert.equal(ctx.getUserName(), "alice");
    ctx.clearAuth();
    assert.equal(ctx.getToken(), "");
    assert.equal(ctx.getUserName(), "");
});

await test("window.XSW_API_BASE 可覆盖（直连 Worker 场景）", async () => {
    calls.length = 0;
    ctx.XSW_API_BASE = "https://xschoolwork.minecraftcaldson.workers.dev/";
    assert.equal(ctx.apiBase(), "https://xschoolwork.minecraftcaldson.workers.dev");
    await ctx.api("/me", {});
    assert.equal(calls[0].url, "https://xschoolwork.minecraftcaldson.workers.dev/me");
    assert.equal(ctx.wsUrl("/voice/ws"), "wss://xschoolwork.minecraftcaldson.workers.dev/voice/ws");
    delete ctx.XSW_API_BASE;
    assert.equal(ctx.apiBase(), "/api");
});

await test("HTML 响应（没到 Worker）抛出带提示的错误，而不是静默失败", async () => {
    const htmlCtx = makeContext(async () =>
        new Response("<!DOCTYPE html><html>405</html>", { status: 405, headers: { "content-type": "text/html" } })
    );
    await assert.rejects(
        () => htmlCtx.api("/login", { name: "a", password: "b" }),
        (e) => /HTML/.test(e.message) && /405/.test(e.message)
    );
});

await test("401 且带 token 时清除本地登录态", async () => {
    const c401 = makeContext(async () =>
        new Response(JSON.stringify({ ok: false, error: "Invalid token" }), {
            status: 401,
            headers: { "content-type": "application/json" },
        })
    );
    c401.setToken("stale-token");
    const r = await c401.api("/me", {});
    assert.equal(r.ok, false);
    assert.equal(c401.getToken(), "");
});

await test("daysBetween / fmtDateTime / pad 辅助函数已恢复", async () => {
    assert.equal(typeof ctx.daysBetween, "function");
    assert.equal(typeof ctx.fmtDateTime, "function");
    assert.equal(ctx.pad(3), "03");
    const d = new Date();
    assert.equal(ctx.daysBetween(`${d.getFullYear()}-${ctx.pad(d.getMonth() + 1)}-${ctx.pad(d.getDate())}`), 0);
});

/* ---------------- 页面静态检查（防止乱码 / 脚本语法错误 / 缓存戳漏改） ---------------- */

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const PAGES = ["index.html", "manager.html", "group.html", "grouplink.html", "voice.html"];

for (const page of PAGES) {
    const html = fs.readFileSync(PUBLIC_DIR + page, "utf8");

    await test(`${page} 内联脚本没有语法错误`, async () => {
        const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
        assert.ok(inline.length > 0, "没有找到内联脚本");
        for (const code of inline) new vm.Script(code);
    });

    await test(`${page} 引用带缓存戳的 /js/api.js`, async () => {
        assert.match(html, /<script src="\/js\/api\.js\?v=\d+"><\/script>/);
    });

    await test(`${page} 中文没有乱码（UTF-8 未被二次编码）`, async () => {
        assert.ok(!/[\uFFFD]/.test(html), "包含替换字符 U+FFFD");
        assert.ok(!/鐧|鈥|锛|鏂|娴|缃戠/.test(html), "包含疑似 GBK/UTF-8 二次编码产物");
        assert.match(html, /lang="zh-CN"/);
    });
}

console.log("\n" + "=".repeat(60));
console.log(`结果：${pass} 通过，${failures.length} 失败`);
if (failures.length) process.exitCode = 1;

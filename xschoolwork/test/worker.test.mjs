// XSchoolWork Worker 本地逻辑验证（不依赖 workerd / 网络）
// 直接 import src/index.js，mock KV + Durable Object，模拟浏览器/curl 请求。
// 运行：node test/worker.test.mjs  （或 npm test）
import assert from "node:assert";

const mod = await import(new URL("../src/index.js", import.meta.url));
const worker = mod.default;
const XWork = mod.XWork;

class FakeKV {
    constructor() {
        this.map = new Map();
    }
    async get(key, type) {
        const v = this.map.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
    }
    async put(key, value) {
        this.map.set(key, value);
    }
    async delete(key) {
        this.map.delete(key);
    }
}

class FakeStorage {
    constructor() {
        this.map = new Map();
    }
    async get(key) {
        return this.map.has(key) ? structuredClone(this.map.get(key)) : undefined;
    }
    async put(key, value) {
        this.map.set(key, structuredClone(value));
    }
    async delete(key) {
        this.map.delete(key);
    }
    async list({ prefix } = {}) {
        const out = new Map();
        for (const [k, v] of this.map) {
            if (!prefix || k.startsWith(prefix)) out.set(k, structuredClone(v));
        }
        return out;
    }
}

function makeEnv() {
    const kv = new FakeKV();
    const state = { storage: new FakeStorage() };
    const env = {};
    const doStub = {
        // 走真实 DO fetch 路径（验证 fetch() 返回的是 Response 而不是普通对象）
        fetch: async (input, init) => {
            const instance = new XWork(state, env);
            return instance.fetch(new Request(input, init));
        },
    };
    env.XSchoolWorkKV = kv;
    env.XWork = { idFromName: (n) => "id:" + n, get: () => doStub };
    return { env, kv, state };
}

async function call(env, path, opts = {}) {
    const { method = "POST", body = null, headers = {}, origin = null } = opts;
    const h = { ...headers };
    if (body !== null) h["content-type"] = "application/json";
    if (origin) h.origin = origin;
    const req = new Request("https://xsw.caldson.us.ci" + path, {
        method,
        headers: h,
        body: body === null ? undefined : JSON.stringify(body),
    });
    const res = await worker.fetch(req, env);
    const text = await res.text();
    let data = null;
    try {
        data = JSON.parse(text);
    } catch {
        data = null;
    }
    const hdrs = {};
    res.headers.forEach((v, k) => (hdrs[k] = v));
    return { status: res.status, headers: hdrs, text, data };
}

let pass = 0;
const failures = [];
async function test(name, fn) {
    try {
        await fn();
        pass++;
        console.log("PASS  " + name);
    } catch (e) {
        failures.push({ name, error: e });
        console.log("FAIL  " + name + "\n      " + String(e && e.message ? e.message : e));
    }
}

/* ---------------- 用例 ---------------- */

const { env } = makeEnv();

await test("GET /api/health 返回 200 JSON ok:true（同源 /api 前缀可用）", async () => {
    const r = await call(env, "/api/health", { method: "GET" });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.match(r.headers["content-type"], /application\/json/);
});

await test("GET /health（不带 /api）同样可用（Worker 自身域名）", async () => {
    const r = await call(env, "/health", { method: "GET" });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
});

await test("OPTIONS /api/login 预检返回 204 + CORS 头", async () => {
    const r = await call(env, "/api/login", {
        method: "OPTIONS",
        origin: "https://xsw.caldson.us.ci",
        headers: { "access-control-request-method": "POST", "access-control-request-headers": "content-type,authorization" },
    });
    assert.equal(r.status, 204);
    assert.equal(r.headers["access-control-allow-origin"], "*");
    assert.match(r.headers["access-control-allow-headers"], /Authorization/i);
});

await test("POST /api/register 返回 200 且直接带 token", async () => {
    const r = await call(env, "/api/register", { body: { name: "alice", password: "pw-alice" } });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.name, "alice");
    assert.ok(r.data.token && typeof r.data.token === "string" && r.data.token.length > 10);
});

await test("重复注册返回 409 JSON", async () => {
    const r = await call(env, "/api/register", { body: { name: "alice", password: "pw-alice" } });
    assert.equal(r.status, 409);
    assert.equal(r.data.ok, false);
    assert.match(r.headers["content-type"], /application\/json/);
});

await test("POST /api/login 正确密码返回 token", async () => {
    const r = await call(env, "/api/login", { body: { name: "alice", password: "pw-alice" } });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.ok(r.data.token);
});

let aliceToken = null;
await test("POST /api/me 带 Bearer token 返回用户名", async () => {
    const login = await call(env, "/api/login", { body: { name: "alice", password: "pw-alice" } });
    aliceToken = login.data.token;
    const r = await call(env, "/api/me", { headers: { authorization: "Bearer " + aliceToken } });
    assert.equal(r.status, 200);
    assert.equal(r.data.name, "alice");
});

await test("POST /api/me 无 token 返回 401 JSON", async () => {
    const r = await call(env, "/api/me", {});
    assert.equal(r.status, 401);
    assert.equal(r.data.ok, false);
    assert.match(r.headers["content-type"], /application\/json/);
});

await test("错误密码返回 401；不存在用户返回 404（都是 JSON）", async () => {
    const bad = await call(env, "/api/login", { body: { name: "alice", password: "wrong" } });
    assert.equal(bad.status, 401);
    assert.match(bad.headers["content-type"], /application\/json/);
    const missing = await call(env, "/api/login", { body: { name: "nobody", password: "x" } });
    assert.equal(missing.status, 404);
    assert.match(missing.headers["content-type"], /application\/json/);
});

await test("注册时返回的 token 可以立即用于 /api/me（无需再 login）", async () => {
    const reg = await call(env, "/api/register", { body: { name: "bob", password: "pw-bob" } });
    assert.equal(reg.status, 200);
    const me = await call(env, "/api/me", { headers: { authorization: "Bearer " + reg.data.token } });
    assert.equal(me.status, 200);
    assert.equal(me.data.name, "bob");
});

await test("不带 /api 的旧路径仍然兼容（/login + Authorization）", async () => {
    const login = await call(env, "/login", { body: { name: "alice", password: "pw-alice" } });
    assert.equal(login.status, 200);
    const me = await call(env, "/me", { headers: { authorization: "Bearer " + login.data.token } });
    assert.equal(me.status, 200);
    assert.equal(me.data.name, "alice");
});

await test("群组全流程（DO 转发）：创建 -> 列表 -> 加入 -> 群信息", async () => {
    const create = await call(env, "/api/group/create", {
        headers: { authorization: "Bearer " + aliceToken },
        body: { name: "g1" },
    });
    assert.equal(create.status, 200);
    assert.equal(create.data.ok, true);

    const list = await call(env, "/api/group/mylist", { headers: { authorization: "Bearer " + aliceToken }, body: {} });
    assert.equal(list.status, 200);
    assert.equal(list.data.groups.length, 1);
    assert.equal(list.data.groups[0].name, "g1");

    const bobLogin = await call(env, "/api/login", { body: { name: "bob", password: "pw-bob" } });
    const bobToken = bobLogin.data.token;
    const join = await call(env, "/api/group/join", { headers: { authorization: "Bearer " + bobToken }, body: { name: "g1" } });
    assert.equal(join.status, 200, JSON.stringify(join.data));

    const info = await call(env, "/api/group/info", { headers: { authorization: "Bearer " + bobToken }, body: { name: "g1" } });
    assert.equal(info.status, 200);
    assert.deepEqual(info.data.group.members.sort(), ["alice", "bob"]);
});

await test("未知接口 /api/nope（已登录）返回 404 JSON（不是 HTML）", async () => {
    const r = await call(env, "/api/nope", { headers: { authorization: "Bearer " + aliceToken } });
    assert.equal(r.status, 404);
    assert.match(r.headers["content-type"], /application\/json/);
    assert.equal(r.data.ok, false);
});

await test("token 过期/伪造 -> /api/me 401 JSON", async () => {
    const r = await call(env, "/api/me", { headers: { authorization: "Bearer fake-token" } });
    assert.equal(r.status, 401);
    assert.equal(r.data.ok, false);
});

console.log("\n" + "=".repeat(60));
console.log(`结果：${pass} 通过，${failures.length} 失败`);
if (failures.length) {
    for (const f of failures) console.log(" - FAIL: " + f.name);
    process.exitCode = 1;
}

// 线上黑盒验证：https://xsw.caldson.us.ci/api/*
// 只用 Node 内置 fetch，不依赖 curl/PowerShell 的引号处理。
// 运行：node test/live.test.mjs （或 npm run test:live）
// 可用 XSW_BASE 覆盖地址，例如 XSW_BASE=http://127.0.0.1:8787
// 注意：每次会注册一个随机测试账号（KV 里会留记录），只用于人工验收。
const BASE = (process.env.XSW_BASE || "https://xsw.caldson.us.ci").replace(/\/+$/, "");
const ORIGIN = BASE;

const name = "__lead_probe_" + Date.now();
const password = "pw-" + Math.random().toString(36).slice(2, 10);

let pass = 0;
const failures = [];
function check(label, cond, extra) {
    if (cond) {
        pass++;
        console.log("PASS  " + label);
    } else {
        failures.push(label + (extra ? " -> " + extra : ""));
        console.log("FAIL  " + label + (extra ? " -> " + extra : ""));
    }
}

async function req(path, { method = "POST", body = null, token = null, headers = {}, origin = null } = {}) {
    const h = { ...headers };
    if (body !== null) h["content-type"] = "application/json";
    if (token) h.authorization = "Bearer " + token;
    if (origin) h.origin = origin;
    const res = await fetch(BASE + path, {
        method,
        headers: h,
        body: body === null ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try {
        data = JSON.parse(text);
    } catch {
        data = null;
    }
    return {
        status: res.status,
        ct: res.headers.get("content-type") || "",
        acao: res.headers.get("access-control-allow-origin"),
        acah: res.headers.get("access-control-allow-headers"),
        text,
        data,
    };
}

console.log("测试账号: " + name + "\n");

/* 1. health */
let r = await req("/api/health", { method: "GET" });
check("GET /api/health -> 200 JSON ok:true", r.status === 200 && r.data && r.data.ok === true, `status=${r.status} body=${r.text.slice(0, 120)}`);

/* 2. 注册直接返回 token */
r = await req("/api/register", { body: { name, password }, origin: ORIGIN });
const regToken = r.data && r.data.token;
check("POST /api/register -> 200 ok:true + token", r.status === 200 && r.data.ok === true && typeof regToken === "string" && regToken.length > 10, `status=${r.status} body=${r.text.slice(0, 200)}`);

/* 3. 登录 */
r = await req("/api/login", { body: { name, password }, origin: ORIGIN });
const token = r.data && r.data.token;
check("POST /api/login -> 200 ok:true + token", r.status === 200 && r.data.ok === true && typeof token === "string", `status=${r.status} body=${r.text.slice(0, 200)}`);

/* 4. /me */
r = await req("/api/me", { body: {}, token, origin: ORIGIN });
check("POST /api/me (Bearer) -> 200 name 匹配", r.status === 200 && r.data.ok === true && r.data.name === name, `status=${r.status} body=${r.text.slice(0, 200)}`);

/* 5. 注册 token 立即可用（KV 写后读） */
r = await req("/api/me", { body: {}, token: regToken, origin: ORIGIN });
check("注册返回的 token 立即用于 /api/me -> 200", r.status === 200 && r.data.ok === true && r.data.name === name, `status=${r.status} body=${r.text.slice(0, 200)}`);

/* 6. preflight */
r = await req("/api/login", {
    method: "OPTIONS",
    origin: ORIGIN,
    headers: { "access-control-request-method": "POST", "access-control-request-headers": "content-type,authorization" },
});
check(
    "OPTIONS /api/login -> 204 + CORS 头",
    r.status === 204 && r.acao === "*" && /Authorization/i.test(r.acah || ""),
    `status=${r.status} acao=${r.acao} acah=${r.acah}`
);

/* 7. 错误路径必须是 JSON */
r = await req("/api/login", { body: { name, password: "definitely-wrong" } });
check("错误密码 -> 401 JSON", r.status === 401 && r.data && r.data.ok === false && /json/.test(r.ct), `status=${r.status} ct=${r.ct} body=${r.text.slice(0, 120)}`);

r = await req("/api/login", { body: { name: "no_such_user_" + Date.now(), password: "x" } });
check("不存在用户 -> 404 JSON", r.status === 404 && r.data && r.data.ok === false && /json/.test(r.ct), `status=${r.status} ct=${r.ct} body=${r.text.slice(0, 120)}`);

r = await req("/api/register", { body: { name, password } });
check("重复注册 -> 409 JSON", r.status === 409 && r.data && r.data.ok === false && /json/.test(r.ct), `status=${r.status} ct=${r.ct} body=${r.text.slice(0, 120)}`);

r = await req("/api/me", { body: {} });
check("无 token 访问 /api/me -> 401 JSON", r.status === 401 && r.data && r.data.ok === false && /json/.test(r.ct), `status=${r.status} ct=${r.ct} body=${r.text.slice(0, 120)}`);

r = await req("/api/not-a-real-route", { body: {}, token });
check("未知接口（已登录）-> 404 JSON", r.status === 404 && r.data && r.data.ok === false && /json/.test(r.ct), `status=${r.status} ct=${r.ct} body=${r.text.slice(0, 120)}`);

/* 8. 群组流程（真实 Durable Object + KV） */
r = await req("/api/group/create", { body: { name: "live_" + name }, token });
check("创建群聊 -> 200", r.status === 200 && r.data.ok === true, `status=${r.status} body=${r.text.slice(0, 160)}`);

r = await req("/api/group/mylist", { body: {}, token });
const groups = (r.data && r.data.groups) || [];
check("群聊列表包含新建的群", r.status === 200 && groups.some((g) => g.name === "live_" + name), `status=${r.status} body=${r.text.slice(0, 200)}`);

/* 清理：删除测试群，避免给线上留垃圾 */
r = await req("/api/group/delete", { body: { name: "live_" + name }, token });
check("清理：删除测试群 -> 200", r.status === 200 && r.data.ok === true, `status=${r.status} body=${r.text.slice(0, 160)}`);

console.log("\n" + "=".repeat(60));
console.log(`结果：${pass} 通过，${failures.length} 失败`);
if (failures.length) {
    for (const f of failures) console.log(" - FAIL: " + f);
    process.exitCode = 1;
}

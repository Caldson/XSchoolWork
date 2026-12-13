(function () {
    /**
     * 后端 API 基础地址。
     *
     * ⚠️ 修改本文件后，请把 5 个页面里的 /js/api.js?v=N 的 N 加 1，
     *    否则 Cloudflare / GitHub Pages 的 4 小时缓存可能会让用户继续用旧脚本。
     *
     * 部署形态：
     *   静态前端：GitHub Pages（https://xsw.caldson.us.ci/）
     *   后端 API：Cloudflare Worker `xschoolwork`，通过
     *             Cloudflare Worker 路由 xsw.caldson.us.ci/api/* 同源承接。
     *
     * 因此默认使用同源相对地址 "/api"：
     *   - 不依赖被网络屏蔽的 *.workers.dev 域名；
     *   - 前端的请求路径自动变成 https://xsw.caldson.us.ci/api/login 等；
     *   - Worker 内部会自动剥掉 "/api" 前缀，按 /login、/register 处理。
     *
     * 需要临时切换（本地调 Worker、或改用其它域名）时，可以：
     *   1) 页面里先设置 window.XSW_API_BASE = "https://xxx.workers.dev";
     *   2) 或在控制台执行 localStorage.setItem("xsw_api_base", "https://xxx.workers.dev");
     *   3) 或传一个 <meta name="xsw-api-base" content="...">。
     */
    const DEFAULT_BASE = "/api";
    const TOKEN_KEY = "token";
    const NAME_KEY = "username";
    const BASE_STORAGE_KEY = "xsw_api_base";

    function normalizeBase(base) {
        const s = String(base == null ? "" : base).trim();
        if (!s) return "";
        return s.replace(/\/+$/, "");
    }

    function readMetaBase() {
        try {
            const el = document.querySelector('meta[name="xsw-api-base"]');
            return el ? el.getAttribute("content") : "";
        } catch (e) {
            return "";
        }
    }

    /** 当前生效的 API 基础地址（始终不带结尾斜杠） */
    function apiBase() {
        if (typeof window.XSW_API_BASE === "string" && window.XSW_API_BASE) {
            return normalizeBase(window.XSW_API_BASE);
        }
        const meta = readMetaBase();
        if (meta) return normalizeBase(meta);
        try {
            const saved = localStorage.getItem(BASE_STORAGE_KEY);
            if (saved) return normalizeBase(saved);
        } catch (e) {
            /* localStorage 不可用时忽略 */
        }
        return DEFAULT_BASE;
    }

    function getToken() {
        return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || "";
    }

    function setToken(token) {
        if (!token) {
            localStorage.removeItem(TOKEN_KEY);
            sessionStorage.removeItem(TOKEN_KEY);
            return;
        }
        localStorage.setItem(TOKEN_KEY, token);
    }

    /** 清空所有本地登录态（token + 用户名） */
    function clearAuth() {
        try {
            localStorage.removeItem(TOKEN_KEY);
            localStorage.removeItem(NAME_KEY);
        } catch (e) {
            /* localStorage 不可用时忽略 */
        }
        try {
            sessionStorage.removeItem(TOKEN_KEY);
        } catch (e) {
            /* sessionStorage 不可用时忽略 */
        }
    }

    function getUserName() {
        return localStorage.getItem(NAME_KEY) || "";
    }

    function setUserName(name) {
        if (name) localStorage.setItem(NAME_KEY, name);
    }

    function whoami() {
        return getUserName();
    }

    function requireLogin() {
        if (!getToken()) {
            location.href = "/index.html";
            return false;
        }
        return true;
    }

    /** 把 API 路径解析成绝对 URL（用于错误提示/调试） */
    function apiUrl(path) {
        const base = apiBase();
        try {
            return new URL(base + path, location.href).toString();
        } catch (e) {
            return base + path;
        }
    }

    /**
     * 构造 WebSocket 地址（语音信令等）。
     * 会跟随 apiBase() 走：默认同源 "/api" -> wss://当前域名/api/voice/ws
     */
    function wsUrl(path) {
        const base = apiBase();
        const suffix = path.charAt(0) === "/" ? path : "/" + path;
        let u;
        try {
            if (/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) {
                const b = new URL(base);
                u = new URL(b.pathname.replace(/\/+$/, "") + suffix, b.origin);
            } else {
                u = new URL(base + suffix, location.href);
            }
        } catch (e) {
            u = new URL(suffix, location.href);
        }
        u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
        return u.toString();
    }

    /**
     * 调用后端接口。
     * @param {string} path   接口路径，如 "/login"（不带 /api，apiBase 会自动加）
     * @param {object} params 请求参数（POST JSON）
     * @param {{silent?: boolean}} opts
     * @returns {Promise<object>} 服务端返回的 JSON（失败时也会返回 {ok:false, error}，由调用方判断）
     */
    async function api(path, params = {}, opts = {}) {
        const base = apiBase();
        const url = base + path;
        const token = getToken();
        const headers = { "Content-Type": "application/json" };
        if (token) headers["Authorization"] = "Bearer " + token;

        let res;
        try {
            res = await fetch(url, {
                method: "POST",
                headers,
                body: JSON.stringify(params || {}),
            });
        } catch (e) {
            if (!opts.silent) console.error("[api] 网络请求失败:", url, e);
            throw new Error("网络请求失败，请检查网络连接或 API 地址（" + url + "）");
        }

        const text = await res.text();
        let data = null;
        if (text) {
            try {
                data = JSON.parse(text);
            } catch (e) {
                data = null;
            }
        }

        if (data === null) {
            // 不是 JSON：最常见的原因是请求没有到达 Worker，
            // 而是被静态站（GitHub Pages）用 404 / 405 的 HTML 接住了。
            const looksHtml = /^\s*</.test(text);
            if (!opts.silent) console.error("[api] 非 JSON 响应:", url, res.status, text.slice(0, 200));
            if (looksHtml) {
                throw new Error(
                    "接口 " + url + " 返回了 HTML（" + res.status + "），说明请求没有到达 Worker。" +
                    "请确认 Cloudflare 路由 " + location.host + "/api/* 已指向 xschoolwork Worker。"
                );
            }
            throw new Error("接口 " + url + " 返回 " + res.status + "，但内容不是合法 JSON");
        }

        if (res.status === 401 && token && !opts.silent) {
            // token 失效：清掉本地登录态，让用户重新登录
            localStorage.removeItem(TOKEN_KEY);
            sessionStorage.removeItem(TOKEN_KEY);
        }

        return data;
    }

    /* ---------- 通用小工具（页面脚本会用到） ---------- */

    function pad(n) {
        return String(n).padStart(2, "0");
    }

    function fmtDateTime(iso) {
        const d = new Date(iso);
        if (isNaN(d)) return iso;
        return (
            d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
            " " + pad(d.getHours()) + ":" + pad(d.getMinutes())
        );
    }

    function daysBetween(dateStr) {
        const target = new Date(dateStr + "T00:00:00");
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        return Math.round((target - today) / 86400000);
    }

    window.api = api;
    window.apiBase = apiBase;
    window.apiUrl = apiUrl;
    window.wsUrl = wsUrl;
    window.getToken = getToken;
    window.setToken = setToken;
    window.clearAuth = clearAuth;
    window.getUserName = getUserName;
    window.setUserName = setUserName;
    window.whoami = whoami;
    window.requireLogin = requireLogin;
    window.pad = pad;
    window.fmtDateTime = fmtDateTime;
    window.daysBetween = daysBetween;
})();

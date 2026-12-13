(function () {
    // 后端 Worker 地址；同域部署留空即可
    const BASE_URL = "https://xschoolwork.minecraftcaldson.workers.dev";

    function getToken() {
        return localStorage.getItem("token") || sessionStorage.getItem("token") || "";
    }

    function setToken(token) {
        if (!token) {
            localStorage.removeItem("token");
            sessionStorage.removeItem("token");
            return;
        }
        localStorage.setItem("token", token);
    }

    function getUserName() {
        return localStorage.getItem("username") || "";
    }

    function setUserName(name) {
        if (name) localStorage.setItem("username", name);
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

    async function api(path, params = {}, opts = {}) {
        const url = BASE_URL + path;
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
            if (!opts.silent) console.error("fetch failed:", e);
            throw new Error("网络请求失败，请检查后端地址或跨域配置");
        }

        if (!res.ok) {
            const text = await res.text();
            if (text.startsWith("<")) throw new Error(`接口返回了 HTML (${res.status})，请检查 BASE_URL 是否指向 Worker！`);
            throw new Error(`请求失败 (${res.status}): ${text.slice(0, 50)}`);
        }

        // 【新增】先检查状态码，404/500 直接抛错，不走 json 解析
        if (!res.ok) {
            const text = await res.text();
            if (text.startsWith("<")) {
                throw new Error(`接口 ${path} 返回了 HTML (可能是 404)，请检查 BASE_URL 是否指向 Worker！`);
            }
            throw new Error(`请求失败 (${res.status}): ${text.slice(0, 50)}`);
        }

        // 【新增】检查 Content-Type
        const contentType = res.headers.get("content-type") || "";
        if (!contentType.includes("application/json")) {
            const text = await res.text();
            throw new Error(`期望 JSON，但收到 ${contentType}，请检查接口地址`);
        }

        let data;
        try {
            data = await res.json();
        } catch (e) {
            throw new Error("响应格式错误，不是合法 JSON");
        }

        if (res.status === 401 && !opts.silent) {
            localStorage.removeItem("token");
            sessionStorage.removeItem("token");
        }
        return data;
    }

    window.api = api;
    window.getToken = getToken;
    window.setToken = setToken;
    window.getUserName = getUserName;
    window.setUserName = setUserName;
    window.whoami = whoami;
    window.requireLogin = requireLogin;
})();
(function () {
    // 后端 Worker 地址；同域部署留空即可
    const BASE_URL = "https://xschoolwork.minecraftcaldson.workers.dev/";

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
            throw e;
        }

        let data;
        try {
            data = await res.json();
        } catch {
            data = { ok: false, error: "响应格式错误 (" + res.status + ")" };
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
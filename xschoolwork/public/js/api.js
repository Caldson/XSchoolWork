async function api(path, data = {}) {
    const token = sessionStorage.getItem("token");
    const res = await fetch(path, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + (token || ""),
        },
        body: JSON.stringify(data),
    });
    return res.json();
}

function whoami() {
    return sessionStorage.getItem("name");
}

function requireLogin() {
    if (!sessionStorage.getItem("token")) {
        location.href = "/index.html";
        return false;
    }
    return true;
}

function pad(n) {
    return String(n).padStart(2, "0");
}

function fmtDateTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return iso;
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function daysBetween(dateStr) {
    const target = new Date(dateStr + "T00:00:00");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((target - today) / 86400000);
}
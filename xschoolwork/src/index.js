import { json, corsHeaders } from "./http.js";

/* ============================================================
 * Durable Object：群组 / 聊天 / 任务 / 日历 / 倒计时 / 语音信令
 * ============================================================ */

export class XWork {
    constructor(state, env) {
        this.state = state;
        this.env = env;
        /** roomId -> Set<WebSocket> */
        this.rooms = new Map();
    }

    async fetch(request) {
        const url = new URL(request.url);

        if (url.pathname === "/__do") {
            const body = await request.json();
            return this.dispatch(body.action, body.params || {});
        }

        if (url.pathname === "/__voice") {
            return this.handleVoice(request, url);
        }

        return new Response("XWork ok");
    }

    /* ---------- 语音信令（WebSocket） ---------- */

    async handleVoice(request, url) {
        if (request.headers.get("Upgrade") !== "websocket") {
            return new Response("Expected websocket", { status: 426 });
        }
        const group = url.searchParams.get("group") || "";
        const room = url.searchParams.get("room") || "default";
        const user = url.searchParams.get("user") || "anonymous";
        const roomKey = `${group}::${room}`;

        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        server.accept();

        if (!this.rooms.has(roomKey)) this.rooms.set(roomKey, new Set());
        const set = this.rooms.get(roomKey);

        // 通知房间里已有的人：新人来了
        const peers = [...set].map((ws) => ws.__user).filter(Boolean);
        this.broadcast(set, { type: "peer-joined", user, peers });

        // 告诉新人：现在房间里有哪些人
        server.send(JSON.stringify({ type: "welcome", user, peers }));
        server.__user = user;
        set.add(server);

        server.addEventListener("message", (ev) => {
            let msg;
            try {
                msg = JSON.parse(ev.data);
            } catch {
                return;
            }
            // 只允许转发信令类型，防止乱发
            const allowed = ["offer", "answer", "ice", "speaking", "mute", "bye"];
            if (!allowed.includes(msg.type)) return;
            msg.from = user;
            this.broadcast(set, msg, server);
        });

        const cleanup = () => {
            set.delete(server);
            this.broadcast(set, { type: "peer-left", user });
            if (set.size === 0) this.rooms.delete(roomKey);
        };
        server.addEventListener("close", cleanup);
        server.addEventListener("error", cleanup);

        return new Response(null, { status: 101, webSocket: client });
    }

    broadcast(set, msg, except = null) {
        const data = JSON.stringify(msg);
        for (const ws of set) {
            if (ws === except) continue;
            try {
                ws.send(data);
            } catch {}
        }
    }

    async getGroup(name) {
        return (await this.state.storage.get(`group:${name}`)) || null;
    }

    async saveGroup(name, group) {
        await this.state.storage.put(`group:${name}`, group);
    }

    normalize(group) {
        if (!group.tasks) group.tasks = { 语文: [], 数学: [], 英语: [], 其他: [] };
        if (!group.chat) group.chat = [];
        if (!group.calendar) group.calendar = {};
        if (!group.countdown) group.countdown = {};
        return group;
    }

    async dispatch(action, p) {
        switch (action) {
            case "group.create":
                return this.groupCreate(p);
            case "group.join":
                return this.groupJoin(p);
            case "group.leave":
                return this.groupLeave(p);
            case "group.delete":
                return this.groupDelete(p);
            case "group.info":
                return this.groupInfo(p);
            case "group.myList":
                return this.groupMyList(p);
            case "link.add":
                return this.groupLinkAdd(p);
            case "link.delete":
                return this.groupLinkDelete(p);
            case "link.list":
                return this.groupLinkList(p);
            case "chat.send":
                return this.chatSend(p);
            case "chat.get":
                return this.chatGet(p);
            case "chat.delete":
                return this.chatDelete(p);
            case "task.create":
                return this.taskCreate(p);
            case "task.list":
                return this.taskList(p);
            case "calendar.get":
                return this.calendarGet(p);
            case "calendar.new":
                return this.calendarNew(p);
            case "calendar.delete":
                return this.calendarDelete(p);
            case "countdown.get":
                return this.countdownGet(p);
            case "countdown.new":
                return this.countdownNew(p);
            case "countdown.delete":
                return this.countdownDelete(p);
            default:
                return { status: 404, body: { ok: false, error: "Unknown action" } };
        }
    }

    /* ---------- 群组 ---------- */

    async groupCreate({ name, owner }) {
        if (!name) {
            return { status: 400, body: { ok: false, error: "Missing group name" } };
        }
        if (!owner) {
            return { status: 400, body: { ok: false, error: "Missing owner" } };
        }
        if (await this.getGroup(name)) {
            return { status: 409, body: { ok: false, error: "Group already exists" } };
        }
        await this.saveGroup(name, {
            name,
            owner,
            members: [owner],
            tasks: { 语文: [], 数学: [], 英语: [], 其他: [] },
            chat: [],
            calendar: {},
            countdown: {},
        });
        return { status: 200, body: { ok: true } };
    }

    async groupJoin({ name, user }) {
        const group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        if (group.members.includes(user)) {
            return { status: 409, body: { ok: false, error: "Already in group" } };
        }
        group.members.push(user);
        await this.saveGroup(name, group);
        return { status: 200, body: { ok: true } };
    }

    async groupLeave({ name, user }) {
        const group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        if (group.owner === user) {
            return { status: 403, body: { ok: false, error: "Owner can't leave, delete the group instead" } };
        }
        if (!group.members.includes(user)) {
            return { status: 409, body: { ok: false, error: "Not in group" } };
        }
        group.members = group.members.filter((m) => m !== user);
        await this.saveGroup(name, group);
        return { status: 200, body: { ok: true } };
    }

    async groupDelete({ name, user }) {
        const group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        if (group.owner !== user) {
            return { status: 403, body: { ok: false, error: "You aren't owner of group" } };
        }
        await this.state.storage.delete(`group:${name}`);
        return { status: 200, body: { ok: true } };
    }

    async groupInfo({ name, user }) {
        const group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        if (!group.members.includes(user)) {
            return { status: 403, body: { ok: false, error: "Not in group" } };
        }
        return {
            status: 200,
            body: {
                ok: true,
                group: {
                    name: group.name,
                    owner: group.owner,
                    members: group.members,
                    tasks: group.tasks,
                },
            },
        };
    }

    async groupMyList({ user }) {
        const all = await this.state.storage.list({ prefix: "group:" });
        const groups = [];
        for (const [, g] of all) {
            if (g.members && g.members.includes(user)) {
                groups.push({
                    name: g.name,
                    owner: g.owner,
                    memberCount: g.members.length,
                });
            }
        }
        groups.sort((a, b) => a.name.localeCompare(b.name, "zh"));
        return { status: 200, body: { ok: true, groups } };
    }

    /* ---------- 链接 ---------- */

    async groupLinkAdd({ name, user, link }) {
        if (!link) {
            return { status: 400, body: { ok: false, error: "Missing link" } };
        }
        const group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        if (user !== group.owner) {
            return { status: 403, body: { ok: false, error: "Only owner can add links" } };
        }
        if (await this.state.storage.get(`link:${link}`)) {
            return { status: 400, body: { ok: false, error: "Link already exists" } };
        }
        await this.state.storage.put(`link:${link}`, { name, link });
        return { status: 200, body: { ok: true } };
    }

    async groupLinkDelete({ name, user, link }) {
        if (!link) {
            return { status: 400, body: { ok: false, error: "Missing link" } };
        }
        const group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        if (user !== group.owner) {
            return { status: 403, body: { ok: false, error: "Only owner can delete links" } };
        }
        const rec = await this.state.storage.get(`link:${link}`);
        if (!rec || rec.name !== name) {
            return { status: 404, body: { ok: false, error: "Link not found" } };
        }
        await this.state.storage.delete(`link:${link}`);
        return { status: 200, body: { ok: true } };
    }

    async groupLinkList({ name, user }) {
        const group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        if (!group.members.includes(user)) {
            return { status: 403, body: { ok: false, error: "Not in group" } };
        }
        const all = await this.state.storage.list({ prefix: "link:" });
        const links = [];
        for (const [, rec] of all) {
            if (rec.name === name) links.push(rec.link);
        }
        return { status: 200, body: { ok: true, links } };
    }

    /* ---------- 聊天 ---------- */

    async chatSend({ name, user, message }) {
        if (!message) {
            return { status: 400, body: { ok: false, error: "Missing message" } };
        }
        let group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        group = this.normalize(group);
        if (!group.members.includes(user)) {
            return { status: 403, body: { ok: false, error: "Not in group" } };
        }
        const now = Date.now();
        const d = new Date(now);
        const msg = {
            id: crypto.randomUUID(),
            sender: user,
            message,
            t: now,
            year: d.getFullYear(),
            month: d.getMonth() + 1,
            day: d.getDate(),
            hour: d.getHours(),
            minute: d.getMinutes(),
            second: d.getSeconds(),
        };
        group.chat.push(msg);
        if (group.chat.length > 2000) {
            group.chat = group.chat.slice(-2000);
        }
        await this.saveGroup(name, group);
        return { status: 200, body: { ok: true, message: msg } };
    }

    async chatGet({ name, user }) {
        let group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        group = this.normalize(group);
        if (!group.members.includes(user)) {
            return { status: 403, body: { ok: false, error: "Not in group" } };
        }
        return { status: 200, body: { ok: true, messages: group.chat } };
    }

    async chatDelete({ name, user, id }) {
        if (!id) {
            return { status: 400, body: { ok: false, error: "Missing id" } };
        }
        let group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        group = this.normalize(group);
        const idx = group.chat.findIndex((m) => m.id === id);
        if (idx === -1) {
            return { status: 404, body: { ok: false, error: "Message not found" } };
        }
        const msg = group.chat[idx];
        if (msg.sender !== user && group.owner !== user) {
            return { status: 403, body: { ok: false, error: "You can't delete this message" } };
        }
        group.chat.splice(idx, 1);
        await this.saveGroup(name, group);
        return { status: 200, body: { ok: true } };
    }

    /* ---------- 任务 ---------- */

    async taskCreate({ name, user, subject, task }) {
        if (!task) {
            return { status: 400, body: { ok: false, error: "Missing task" } };
        }
        let group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        group = this.normalize(group);
        if (!group.members.includes(user)) {
            return { status: 403, body: { ok: false, error: "Not in group" } };
        }
        if (!group.tasks[subject]) {
            return { status: 400, body: { ok: false, error: `Unknown subject: ${subject}` } };
        }
        group.tasks[subject].push({ id: crypto.randomUUID(), text: task, by: user, t: Date.now() });
        await this.saveGroup(name, group);
        return { status: 200, body: { ok: true } };
    }

    async taskList({ name, user }) {
        let group = await this.getGroup(name);
        if (!group) {
            return { status: 404, body: { ok: false, error: "Group not found" } };
        }
        group = this.normalize(group);
        if (!group.members.includes(user)) {
            return { status: 403, body: { ok: false, error: "Not in group" } };
        }
        return { status: 200, body: { ok: true, tasks: group.tasks } };
    }

    /* ---------- 日历 ---------- */

    async requireMember(name, user) {
        let group = await this.getGroup(name);
        if (!group) return { group: null, err: { status: 404, body: { ok: false, error: "Group not found" } } };
        group = this.normalize(group);
        if (!group.members.includes(user)) {
            return { group: null, err: { status: 403, body: { ok: false, error: "Not in group" } } };
        }
        return { group, err: null };
    }

    async calendarGet({ name, user }) {
        const { group, err } = await this.requireMember(name, user);
        if (err) return err;
        return { status: 200, body: { ok: true, events: group.calendar } };
    }

    async calendarNew({ name, user, eventName, startDate, startTime, endDate, endTime, repeat }) {
        if (!eventName || !startDate || !startTime) {
            return { status: 400, body: { ok: false, error: "Missing eventName / startDate / startTime" } };
        }
        const { group, err } = await this.requireMember(name, user);
        if (err) return err;
        if (group.calendar[eventName]) {
            return { status: 409, body: { ok: false, error: "Event name already exists" } };
        }
        const repeatRule = repeat || null;
        const allowed = [null, "day", "week", "month", "year"];
        if (!allowed.includes(repeatRule)) {
            return { status: 400, body: { ok: false, error: "Invalid repeat rule" } };
        }
        group.calendar[eventName] = {
            eventName,
            createdBy: user,
            startDate,
            startTime,
            endDate: endDate || null,
            endTime: endTime || null,
            repeat: repeatRule,
            exdates: [],
        };
        await this.saveGroup(name, group);
        return { status: 200, body: { ok: true } };
    }

    async calendarDelete({ name, user, eventName, full, startDate, startTime, endDate, endTime }) {
        if (!eventName) {
            return { status: 400, body: { ok: false, error: "Missing eventName" } };
        }
        const { group, err } = await this.requireMember(name, user);
        if (err) return err;
        const ev = group.calendar[eventName];
        if (!ev) {
            return { status: 404, body: { ok: false, error: "Event not found" } };
        }

        if (full === true || full === "all") {
            delete group.calendar[eventName];
            await this.saveGroup(name, group);
            return { status: 200, body: { ok: true } };
        }

        if (!startDate || !startTime || !endDate || !endTime) {
            return { status: 400, body: { ok: false, error: "Missing startDate/startTime/endDate/endTime" } };
        }
        if (!ev.repeat) {
            delete group.calendar[eventName];
            await this.saveGroup(name, group);
            return { status: 200, body: { ok: true } };
        }
        const key = `${startDate} ${startTime}|${endDate} ${endTime}`;
        if (!ev.exdates.includes(key)) ev.exdates.push(key);
        await this.saveGroup(name, group);
        return { status: 200, body: { ok: true } };
    }

    /* ---------- 倒计时 ---------- */

    async countdownGet({ name, user }) {
        const { group, err } = await this.requireMember(name, user);
        if (err) return err;
        return { status: 200, body: { ok: true, countdowns: group.countdown } };
    }

    async countdownNew({ name, user, cname, date }) {
        if (!cname || !date) {
            return { status: 400, body: { ok: false, error: "Missing name / Date" } };
        }
        const { group, err } = await this.requireMember(name, user);
        if (err) return err;
        if (group.countdown[cname]) {
            return { status: 409, body: { ok: false, error: "Countdown name already exists" } };
        }
        group.countdown[cname] = { name: cname, date, createdBy: user, t: Date.now() };
        await this.saveGroup(name, group);
        return { status: 200, body: { ok: true } };
    }

    async countdownDelete({ name, user, cname }) {
        if (!cname) {
            return { status: 400, body: { ok: false, error: "Missing name" } };
        }
        const { group, err } = await this.requireMember(name, user);
        if (err) return err;
        if (!group.countdown[cname]) {
            return { status: 404, body: { ok: false, error: "Countdown not found" } };
        }
        delete group.countdown[cname];
        await this.saveGroup(name, group);
        return { status: 200, body: { ok: true } };
    }
}

/* ============================================================
 * Worker 入口
 * ============================================================ */

function doStub(env) {
    return env.XWork.get(env.XWork.idFromName("global"));
}

async function callDO(env, action, params) {
    const res = await doStub(env).fetch("https://do/__do", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, params }),
    });
    return { status: res.status, body: await res.json() };
}

async function auth(env, token) {
    if (!token) return null;
    const rec = await env.XSchoolWorkKV.get(`token:${token}`, "json");
    return rec ? rec.name : null;
}

function pickToken(request, p) {
    if (p.token) return p.token;
    const authz = request.headers.get("Authorization");
    if (authz && authz.startsWith("Bearer ")) return authz.slice(7);
    return null;
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const path = url.pathname;

        if (request.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: corsHeaders() });
        }

        /* ---------- 语音信令：WebSocket 升级，不走 JSON 鉴权 ---------- */

        if (path === "/voice/ws") {
            const token = url.searchParams.get("token") || "";
            const user = await auth(env, token);
            if (!user) {
                return new Response("Unauthorized", { status: 401, headers: corsHeaders() });
            }
            const group = url.searchParams.get("group") || "";
            const room = url.searchParams.get("room") || "default";
            const stub = doStub(env);
            const target = new URL("https://do/__voice");
            target.searchParams.set("group", group);
            target.searchParams.set("room", room);
            target.searchParams.set("user", user);
            return stub.fetch(target.toString(), {
                headers: request.headers,
            });
        }

        let bodyParams = {};
        if (request.method === "POST") {
            const ct = request.headers.get("content-type") || "";
            if (ct.includes("application/json")) {
                try {
                    bodyParams = await request.json();
                } catch {}
            }
        }
        const p = { ...Object.fromEntries(url.searchParams), ...bodyParams };

        /* ---------- 账号：走 KV ---------- */

        if (path === "/register") {
            const { name, password } = p;
            if (!name || !password) {
                return json({ ok: false, error: "Missing name or password" }, 400, request);
            }
            if (await env.XSchoolWorkKV.get(`user:${name}`)) {
                return json({ ok: false, error: "User already exists" }, 409, request);
            }
            await env.XSchoolWorkKV.put(`user:${name}`, JSON.stringify({ name, password }));
            return json({ ok: true }, 200, request);
        }

        if (path === "/login") {
            const { name, password } = p;
            if (!name || !password) {
                return json({ ok: false, error: "Missing name or password" }, 400, request);
            }
            const user = await env.XSchoolWorkKV.get(`user:${name}`, "json");
            if (!user) {
                return json({ ok: false, error: "User not found" }, 404, request);
            }
            if (user.password !== password) {
                return json({ ok: false, error: "Invalid password" }, 401, request);
            }
            const token = crypto.randomUUID();
            await env.XSchoolWorkKV.put(
                `token:${token}`,
                JSON.stringify({ name }),
                { expirationTtl: 86400 }
            );
            return json({ ok: true, name, token }, 200, request);
        }

        if (path === "/logout") {
            const token = pickToken(request, p);
            const user = await auth(env, token);
            if (!user) {
                return json({ ok: false, error: "Invalid token" }, 401, request);
            }
            await env.XSchoolWorkKV.delete(`token:${token}`);
            return json({ ok: true }, 200, request);
        }

        if (path === "/me") {
            const user = await auth(env, pickToken(request, p));
            if (!user) {
                return json({ ok: false, error: "Invalid token" }, 401, request);
            }
            return json({ ok: true, name: user }, 200, request);
        }

        /* ---------- 其余全部需要登录，转发给 DO ---------- */

        const user = await auth(env, pickToken(request, p));
        if (!user) {
            return json({ ok: false, error: "Invalid token" }, 401, request);
        }

        const g = (key) => ({ name: p.groupName || p.name, user, [key]: p[key] });

        const routes = {
            "/group/create": () => ["group.create", { name: p.name, owner: user }],
            "/group/join": () => ["group.join", { name: p.name, user }],
            "/group/leave": () => ["group.leave", { name: p.name, user }],
            "/group/delete": () => ["group.delete", { name: p.name, user }],
            "/group/info": () => ["group.info", { name: p.name, user }],
            "/group/mylist": () => ["group.myList", { user }],

            "/group/linkadd": () => ["link.add", { name: p.name, user, link: p.link }],
            "/group/linkdelete": () => ["link.delete", { name: p.name, user, link: p.link }],
            "/group/linklist": () => ["link.list", { name: p.name, user }],

            "/group/chat/send": () => ["chat.send", { name: p.name, user, message: p.message }],
            "/group/chat/get": () => ["chat.get", { name: p.name, user }],
            "/group/chat/delete": () => ["chat.delete", { name: p.name, user, id: p.id }],

            "/group/task/create": () => ["task.create", { name: p.name, user, subject: p.subject, task: p.task }],
            "/group/task/list": () => ["task.list", { name: p.name, user }],

            "/calendar/get": () => ["calendar.get", g("groupName")],
            "/calendar/new": () => ["calendar.new", {
                name: p.groupName,
                user,
                eventName: p.eventName,
                startDate: p.startDate,
                startTime: p.startTime,
                endDate: p.endDate,
                endTime: p.endTime,
                repeat: p.repeat,
            }],
            "/calendar/delete": () => ["calendar.delete", {
                name: p.groupName,
                user,
                eventName: p.eventName,
                full: p.full === undefined ? true : (p.full === "true" ? true : p.full),
                startDate: p.startDate,
                startTime: p.startTime,
                endDate: p.endDate,
                endTime: p.endTime,
            }],

            "/countdown/get": () => ["countdown.get", g("groupName")],
            "/countdown/new": () => ["countdown.new", { name: p.groupName, user, cname: p.name, date: p.Date }],
            "/countdown/delete": () => ["countdown.delete", { name: p.groupName, user, cname: p.name }],
        };

        const route = routes[path];
        if (!route) {
            return new Response("Route or path not found", { status: 404, headers: corsHeaders() });
        }

        const [action, params] = route();
        const { status, body } = await callDO(env, action, params);
        return json(body, status, request);
    },
};


export class XWork {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    return new Response("XWork ok");
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/kv/set") {
      await env.XSchoolWorkKV.put("key", "value");
      return new Response("saved");
    }

    if (url.pathname === "/api/kv/get") {
      const val = await env.XSchoolWorkKV.get("key");
      return new Response(val ?? "(empty)");
    }

    if (url.pathname === "/api/do") {
      const id = env.X_WORK.idFromName("global");
      return env.X_WORK.get(id).fetch(request);
    }

    return new Response("not found", { status: 404 });
  }
};
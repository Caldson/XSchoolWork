const corsHeaders = {
  "Access-Control-Allow-Origin": "*", // 生产环境建议限制为你的 Pages 域名
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

// 处理 OPTIONS 预检
if (request.method === "OPTIONS") {
  return new Response(null, { headers: corsHeaders });
}

// 正常响应附带上
return new Response(JSON.stringify(data), {
  status: 200,
  headers: { "Content-Type": "application/json", ...corsHeaders }
});

export function corsHeaders() {
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
}

export function json(data, status = 200, request = null) {
    const headers = { "Content-Type": "application/json; charset=utf-8" };
    if (request) Object.assign(headers, corsHeaders());
    return new Response(JSON.stringify(data), { status, headers });
}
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
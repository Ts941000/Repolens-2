// Validate once per function instance. Never include credential values in errors.
function configuration(env) {
    const origin = (env.APP_URL?.trim() || (env.VERCEL_ENV === "production"
        ? "https://repolens-2.vercel.app" : "")).replace(/\/$/, "");
    const local = !env.VERCEL && origin === "http://localhost:5000";
    const chroma = env.VECTOR_STORE === "chroma";
    const required = ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "SESSION_SECRET",
        ...(chroma ? ["CHROMA_URL", "CHROMA_TENANT", "CHROMA_DATABASE"] :
            ["SUPABASE_URL", "SUPABASE_SECRET_KEY"])];
    const errors = new Set(required.filter(key => !env[key]?.trim() || env[key] !== env[key].trim()));
    if (!local && !/^https:\/\/[\w.-]+$/.test(origin)) errors.add("APP_URL");
    if (env.SESSION_SECRET && env.SESSION_SECRET.trim().length < 32) errors.add("SESSION_SECRET (32+ characters)");
    if (env.VECTOR_STORE && !["chroma","supabase"].includes(env.VECTOR_STORE)) errors.add("VECTOR_STORE");
    const key = chroma ? "CHROMA_URL" : "SUPABASE_URL";
    try {
        const url = new URL(env[key]);
        const loopback = local && ["localhost", "127.0.0.1"].includes(url.hostname);
        if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) errors.add(key);
        if (url.username || url.password || url.search || url.hash || url.pathname !== "/") errors.add(key);
    } catch { errors.add(key); }
    return {origin, local, errors: [...errors]};
}
module.exports = configuration;

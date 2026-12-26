const embed = require("./Embeddings");
const chroma = require("./chroma");

async function rpc(name, body) {
    const {SUPABASE_URL, SUPABASE_SECRET_KEY} = process.env;
    if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) throw new Error("Configure SUPABASE_URL and SUPABASE_SECRET_KEY.");
    const response = await fetch(SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/rl_" + name, {
        method: "POST", redirect:"error",
        headers: {apikey: SUPABASE_SECRET_KEY, "Content-Type": "application/json"},
        body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error("Supabase request failed (" + response.status + "). Check keys and database setup.");
    if (name !== "store") return response.json();
}

function collection(uid, idx) {
    if (process.env.VECTOR_STORE === "chroma") return chroma(uid, idx);
    return {
        async index(chunks) {
            const vectors = await embed(chunks.map(c => "title: " + c.path + " | text: " + c.content));
            const items = chunks.map((c, i) => ({...c, embedding: vectors[i]}));
            await rpc("store", {uid, idx, items});
        },
        async search(question) {
            const [vector] = await embed(["task: code retrieval | query: " + question]);
            return rpc("match", {uid, idx, query_vector: JSON.stringify(vector)});
        }
    };
}

async function allow(uid, operation) {
    if (process.env.VECTOR_STORE === "chroma") return true;
    const allowed = await rpc("allow", {uid, operation});
    if (typeof allowed !== "boolean") throw new Error("Invalid quota response");
    return allowed;
}

module.exports = {collection, allow};

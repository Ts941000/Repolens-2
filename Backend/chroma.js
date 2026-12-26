const {createHash} = require("node:crypto");
const embed = require("./Embeddings");

function collection(userId, indexId) {
    const {CHROMA_URL, CHROMA_TENANT, CHROMA_DATABASE, CHROMA_API_KEY} = process.env;
    if (!CHROMA_URL || !CHROMA_TENANT || !CHROMA_DATABASE) {
        throw new Error("Configure CHROMA_URL, CHROMA_TENANT and CHROMA_DATABASE.");
    }
    const base = CHROMA_URL.replace(/\/$/, "") + "/api/v2/tenants/" +
        encodeURIComponent(CHROMA_TENANT) + "/databases/" + encodeURIComponent(CHROMA_DATABASE) + "/collections";
    const name = "repo-" + createHash("sha256").update(userId + ":" + indexId).digest("hex").slice(0, 48);

    async function request(path, body) {
        const response = await fetch(base + path, {
            redirect:"error", method: body ? "POST" : "GET",
            headers: {"Content-Type": "application/json",
                ...(CHROMA_API_KEY && {"x-chroma-token": CHROMA_API_KEY})},
            body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) throw new Error("Chroma request failed (" + response.status + "). Check database settings or reanalyze.");
        return response;
    }

    return {
        async index(chunks) {
            const {id} = await (await request("", {name, get_or_create: true})).json();
            for (let i = 0; i < chunks.length; i += 50) {
                const batch = chunks.slice(i, i + 50);
                const embeddings = await embed(batch.map(c => "title: " + c.path + " | text: " + c.content));
                await request("/" + id + "/upsert", {
                    ids: batch.map((_, j) => String(i + j)),
                    embeddings, documents: batch.map(c => c.content),
                    metadatas: batch.map(c => ({path: c.path}))
                });
            }
        },
        async search(question) {
            const {id} = await (await request("/" + name)).json();
            const result = await (await request("/" + id + "/query", {
                query_embeddings: await embed(["task: code retrieval | query: " + question]),
                n_results: 5, include: ["documents", "metadatas", "distances"]
            })).json();
            // Default Chroma distance is squared L2. Both vectors are unit length.
            return result.documents[0].map((content, i) => ({
                content, path: result.metadatas[0][i].path, score: 1 - result.distances[0][i] / 2
            }));
        }
    };
}
module.exports = collection;

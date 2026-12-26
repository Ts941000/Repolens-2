const {lexical} = require("./free");
const { gemini } = require("./Gemini");

module.exports = async function embed(texts) {
    if (!process.env.GEMINI_API_KEY?.trim()) return texts.map(lexical);
    const result = await gemini(client => client.embedContent({
        model: "gemini-embedding-2",
        contents: texts.map(text => ({parts: [{text}]})),
        config: {outputDimensionality: 768}
    }));
    if (result.embeddings?.length !== texts.length) throw new Error("Incomplete Gemini embedding batch.");
    return result.embeddings.map(({values}) => {
        const norm = Math.hypot(...values);
        if (!norm || values.length !== 768) throw new Error("Invalid Gemini embedding.");
        return values.map(v => v / norm);
    });
};

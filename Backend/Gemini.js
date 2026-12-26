const { GoogleGenAI } = require("@google/genai");

function models() {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) throw new Error("GEMINI_API_KEY is missing. Configure it and redeploy.");
    return new GoogleGenAI({ apiKey, vertexai: false, httpOptions: {timeout: 20000} }).models;
}

async function gemini(operation) {
    const client = models();
    try {
        return await operation(client);
    } catch (error) {
        if ([401, 403].includes(error.status) || /API_KEY_INVALID|api key not valid|api key expired/i.test(error.message)) {
            throw new Error("Gemini rejected GEMINI_API_KEY. Check the key and API restrictions.");
        }
        if (error.status === 429) throw new Error("Gemini quota exceeded. Try again later.");
        throw new Error("Gemini request failed. Check model availability and try again.");
    }
}
module.exports = { models, gemini };

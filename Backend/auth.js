const crypto = require("node:crypto");
const cookieSession = require("cookie-session");

module.exports = function auth(app) {
    const { GITHUB_CLIENT_ID: client_id, GITHUB_CLIENT_SECRET: client_secret,
        SESSION_SECRET: secret } = process.env;
    const {origin, local, errors} = require("./config")(process.env);
    if (errors.length) {
        if (process.env.VERCEL_ENV === "preview") {
            // Production cookies and OAuth credentials stay on the production origin.
            app.get("/api/auth/me", (req, res) => res.set("Cache-Control","no-store")
                .json({previewOnly:true}));
        }
        console.error("Missing or invalid RepoLens configuration:", errors.join(", "));
        app.use("/api", (req, res) => res.set("Cache-Control","no-store").status(503)
            .json({message:"Service configuration incomplete. Please contact the site owner."}));
        return;
    }
    const redirect_uri = origin + "/api/auth/github/callback";
    const lifetime = 8 * 3600_000;

    app.set("trust proxy", 1);
    app.use("/api", (req, res, next) => {
        res.set("Cache-Control", "private, no-store");
        res.set("Referrer-Policy", "no-referrer");
        if (req.method !== "GET" && req.get("origin") !== origin && req.headers.cookie) {
            return res.status(403).json({message: "Invalid request origin."});
        }
        next();
    }, cookieSession({
        name: local ? "repolens" : "__Host-repolens",
        keys: [secret], sameSite: "lax", httpOnly: true,
        secure: !local, path: "/", maxAge: lifetime
    }));

    app.get("/api/auth/github", (req, res) => {
        if (req.session.user && req.session.expires > Date.now()) return res.redirect("/");
        const state = crypto.randomBytes(32).toString("base64url");
        const verifier = crypto.randomBytes(32).toString("base64url");
        req.session = {state, verifier, expires: Date.now() + 600_000};
        const params = new URLSearchParams({
            client_id, redirect_uri, state, scope: "read:user",
            code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
            code_challenge_method: "S256"
        });
        res.redirect("https://github.com/login/oauth/authorize?" + params);
    });

    app.get("/api/auth/github/callback", async (req, res) => {
        const { state, verifier, expires } = req.session;
        const { code } = req.query;
        if (!state || state !== req.query.state || !verifier || !(expires > Date.now()) || typeof code !== "string" || !code || code.length > 512) {
            return res.redirect("/?login=failed");
        }
        req.session = null;
        try {
            const token = await fetch("https://github.com/login/oauth/access_token", {
                signal: AbortSignal.timeout(10000), redirect: "error",
                method: "POST", headers: {Accept: "application/json"},
                body: new URLSearchParams({client_id, client_secret, code, redirect_uri, code_verifier: verifier})
            });
            const {access_token} = await token.json();
            if (!token.ok || !access_token) throw new Error();
            const profile = await fetch("https://api.github.com/user", {
                signal: AbortSignal.timeout(10000), redirect: "error",
                headers: {Authorization: "Bearer " + access_token}
            });
            const {id, login} = await profile.json();
            if (!profile.ok || !Number.isSafeInteger(id) || typeof login !== "string" || !login) throw new Error();
            req.session = {user: {id, login}, expires: Date.now() + lifetime};
            res.redirect("/");
        } catch {
            res.redirect("/?login=failed");
        }
    });

    app.post("/api/auth/logout", (req, res) => {
        req.session = null;
        res.sendStatus(204);
    });
    app.use("/api", (req, res, next) => {
        if (!req.session.user || !(req.session.expires > Date.now())) {
            return res.status(401).json({message: "Sign in with GitHub."});
        }
        next();
    });
    app.get("/api/auth/me", (req, res) => res.json(req.session.user));
};


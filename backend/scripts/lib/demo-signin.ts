import crypto from "node:crypto";

/**
 * Signs in to a server running in demo mode the way the web app does (Authorization Code + PKCE against the
 * test sign-in at /oauth) and returns the API access token. The client id and audience are read from the
 * server's own /api/v1/config, so this works against any demo server, local or deployed.
 */
export async function demoSignIn(origin: string, email: string): Promise<string> {
    const config = (await (await fetch(`${origin}/api/v1/config`)).json()) as {
        auth: { issuer: string; clientId: string; audience: string };
    };
    const { issuer, clientId, audience } = config.auth;
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const redirectUri = "rideshare://auth";

    const authorize = await fetch(`${issuer}/authorize`, {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({
            client_id: clientId,
            redirect_uri: redirectUri,
            response_type: "code",
            scope: "openid email profile",
            state: "script",
            code_challenge: challenge,
            code_challenge_method: "S256",
            audience,
            email,
            name: email.split("@")[0]!
        })
    });
    const location = authorize.headers.get("location");
    const code = location ? new URL(location).searchParams.get("code") : null;
    if (!code) throw new Error(`Sign-in as ${email} failed (${authorize.status} to ${location}). Is the server in demo mode?`);

    const token = await fetch(`${issuer}/token`, {
        method: "POST",
        body: new URLSearchParams({
            client_id: clientId,
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            code_verifier: verifier
        })
    });
    if (!token.ok) throw new Error(`Token request failed: ${token.status} ${await token.text()}`);
    return ((await token.json()) as { access_token: string }).access_token;
}

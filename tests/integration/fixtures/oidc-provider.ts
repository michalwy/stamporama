// An OpenID Connect provider for the suites (#3479, ADR-0096 decision 11), served over HTTP on a port
// of this machine: it describes itself, publishes its keys, answers the two addresses of the
// authorization code flow (with PKCE and the client's secret) and has an address for signing out.
// Its tokens are signed with `jose`, and it can be told to get each thing about them wrong.
//
// It has no sign-in screen. Its authorization address answers at once for `person`, whoever the test
// says is signed in there.
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey, type JWK } from "jose";

export interface Person {
  readonly sub: string;
  readonly email?: string;
  readonly email_verified?: boolean;
  readonly name?: string;
}

interface Key {
  readonly kid: string;
  readonly alg: string;
  readonly privateKey: CryptoKey;
  readonly jwk: JWK;
}

interface PendingCode {
  readonly person: Person;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly nonce: string | null;
}

export class OidcProvider {
  readonly clientId = `stamporama-${randomBytes(4).toString("hex")}`;
  readonly clientSecret = randomBytes(16).toString("hex");
  /** Who is signed in there. */
  person: Person | null = null;
  /** Claims put over the right ones in the next ID tokens. */
  wrongClaims: Record<string, unknown> = {};
  /** Sign the next ID tokens with a key that is published nowhere, under the right key's name. */
  forged = false;
  /** Whether it names an address for signing out. */
  signsOut = true;
  /** Accept requests and never answer them. */
  silent = false;
  /** What it calls itself, when that is not where it is. */
  callsItself: string | null = null;
  /** How often its keys have been read. */
  keyReads = 0;
  /** The keys it publishes. The first one signs. */
  keys: Key[] = [];

  private server: Server | null = null;
  private port = 0;
  private readonly codes = new Map<string, PendingCode>();

  get issuer(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  /** Begin to answer, on the port it had before when there was one. */
  async start(): Promise<void> {
    if (this.keys.length === 0) this.keys = [await newKey()];
    this.server = createServer((request, response) => {
      if (this.silent) return;
      this.answer(request, response).catch((error: unknown) => {
        response.statusCode = 500;
        response.end(String(error));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(this.port, "127.0.0.1", resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** A token under one of its keys, or under one it does not publish. */
  async sign(
    type: string,
    claims: Record<string, unknown>,
    { key = this.keys[0], forged = false }: { key?: Key; forged?: boolean } = {}
  ): Promise<string> {
    const privateKey = forged ? (await newKey(key.alg)).privateKey : key.privateKey;
    return new SignJWT(claims).setProtectedHeader({ alg: key.alg, kid: key.kid, typ: type }).sign(privateKey);
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", this.issuer);
    switch (`${request.method} ${url.pathname}`) {
      case "GET /.well-known/openid-configuration":
        return json(response, 200, {
          issuer: this.callsItself ?? this.issuer,
          authorization_endpoint: `${this.issuer}/authorize`,
          token_endpoint: `${this.issuer}/token`,
          jwks_uri: `${this.issuer}/keys`,
          ...(this.signsOut ? { end_session_endpoint: `${this.issuer}/sign-out` } : {}),
          response_types_supported: ["code"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256", "ES256"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
        });
      case "GET /keys":
        this.keyReads += 1;
        return json(response, 200, { keys: this.keys.map(({ jwk }) => jwk) });
      case "GET /authorize":
        return this.authorize(url.searchParams, response);
      case "POST /token":
        return this.token(request, response);
      case "GET /sign-out": {
        this.person = null;
        const back = url.searchParams.get("post_logout_redirect_uri");
        return redirect(response, back ?? this.issuer);
      }
      default:
        return json(response, 404, {});
    }
  }

  private authorize(asked: URLSearchParams, response: ServerResponse): void {
    const redirectUri = asked.get("redirect_uri");
    const codeChallenge = asked.get("code_challenge");
    const scopes = (asked.get("scope") ?? "").split(" ").sort().join(" ");
    if (
      asked.get("client_id") !== this.clientId ||
      asked.get("response_type") !== "code" ||
      asked.get("code_challenge_method") !== "S256" ||
      scopes !== "email openid profile" ||
      !codeChallenge ||
      !redirectUri
    ) {
      return json(response, 400, { error: "invalid_request" });
    }
    const back = new URL(redirectUri);
    back.searchParams.set("state", asked.get("state") ?? "");
    back.searchParams.set("iss", this.callsItself ?? this.issuer);
    if (this.person) {
      const code = randomBytes(16).toString("hex");
      this.codes.set(code, { person: this.person, redirectUri, codeChallenge, nonce: asked.get("nonce") });
      back.searchParams.set("code", code);
    } else {
      back.searchParams.set("error", "access_denied");
    }
    redirect(response, back.toString());
  }

  private async token(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));

    const basic = request.headers.authorization?.match(/^Basic (.+)$/)?.[1];
    const [id, secret] = basic
      ? Buffer.from(basic, "base64").toString("utf8").split(":").map(decodeURIComponent)
      : [form.get("client_id"), form.get("client_secret")];
    if (id !== this.clientId || secret !== this.clientSecret) return json(response, 401, { error: "invalid_client" });

    const code = form.get("code") ?? "";
    const pending = this.codes.get(code);
    this.codes.delete(code);
    const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
    if (!pending || pending.redirectUri !== form.get("redirect_uri") || pending.codeChallenge !== challenge) {
      return json(response, 400, { error: "invalid_grant" });
    }

    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: this.issuer,
      aud: this.clientId,
      iat: now,
      exp: now + 300,
      ...(pending.nonce ? { nonce: pending.nonce } : {}),
      ...pending.person,
      ...this.wrongClaims,
    };
    return json(response, 200, {
      access_token: "an-access-token-the-app-must-not-keep",
      refresh_token: "a-refresh-token-the-app-must-not-keep",
      token_type: "Bearer",
      expires_in: 300,
      scope: "openid email profile",
      id_token: await this.sign("JWT", claims, { forged: this.forged }),
    });
  }
}

/** A key pair as the provider holds one, under a name of its own. */
export async function newKey(alg = "ES256"): Promise<Key> {
  const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
  const kid = randomBytes(6).toString("hex");
  return { kid, alg, privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg, use: "sig" } };
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(302, { location });
  response.end();
}

// Only this webhook uses verify_jwt=false. Never accept unsigned events.
import sdk from "npm:ask-sdk-express-adapter@2.14.0";
// The pinned ASK SDK checks the entire chain before calling _validateRequestBody.
// Deno's Node compatibility layer accepts a single certificate for crypto.verify.
export function makeVerifier() {
  const instance = new sdk.SkillRequestSignatureVerifier();
  type Check = (chain: string, signature: string, body: string) => void;
  const check = (instance as unknown as { _validateRequestBody: Check })
    ._validateRequestBody.bind(instance);
  Object.assign(instance, {
    _validateRequestBody(chain: string, signature: string, body: string) {
      const leaf = chain.trimStart().match(
        /^-----BEGIN CERTIFICATE-----[A-Za-z0-9+\/=\r\n]+-----END CERTIFICATE-----/,
      )?.[0];
      if (!leaf) throw Error("missing leaf");
      check(leaf + "\n", signature, body);
    },
  });
  return instance;
}
const env = (key: string) => Deno.env.get(key) ?? "";
type Envelope = {
  context: {
    System: {
      application: { applicationId: string };
      user: { userId: string };
    };
  };
  request: {
    type: string;
    timestamp: string;
    requestId: string;
    intent?: { name: string; slots?: Record<string, { value?: string }> };
  };
};

export async function serveAlexa(request: Request) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  let stage = "headers";
  const invalid = () => {
    console.warn("alexa-reject:" + stage);
    return new Response(null, { status: 400 });
  };
  try {
    const cert = request.headers.get("SignatureCertChainUrl") ?? "";
    if (
      !/^https:\/\/s3\.amazonaws\.com(:443)?\/echo\.api\/[A-Za-z0-9_-]+\.pem$/i
        .test(cert) || !request.headers.get("Signature-256")
    ) return invalid();
    stage = "body";
    const body = await request.text();
    if (body.length > 131072) return invalid();
    const event: Envelope = JSON.parse(body);
    stage = "time";
    const time = Date.parse(event.request.timestamp);
    if (
      !Number.isFinite(time) || Math.abs(Date.now() - time) > 150000 ||
      !event.request.requestId
    ) return invalid();
    stage = "identity";
    const sys = event.context.System;
    if (
      !sys.application.applicationId?.startsWith("amzn1.ask.skill.") ||
      !sys.user.userId
    ) return invalid();
    stage = "verify";
    const verifier = makeVerifier();
    await verifier.verify(body, Object.fromEntries(request.headers));
    stage = "handler";
    return Response.json(await handleVerified(event));
  } catch (e) {
    if (stage === "verify" && e instanceof Error) {
      const category = [
        "PEM",
        "signature does not match",
        "missing in Signature",
        "expired",
        "certificate chain",
        "unknown certificate",
        "CA store",
        "not implemented",
        "not supported",
        "signing certificate",
        "Unable to load",
        "Invalid key",
        "rootCertificates",
        "not a function",
        "issuer",
        "network",
        "permission",
        "sys access",
        "not trusted",
        "denied",
        "unsupported",
        "trusted",
        "requires",
        "unknown ca",
      ].find((k) => e.message.toLowerCase().includes(k.toLowerCase()));
      stage += ":" + (category ?? "other");
    }
    return invalid();
  }
}
if (import.meta.main || env("DENO_DEPLOYMENT_ID")) Deno.serve(serveAlexa);
const say = (text: string, open = false) => ({
  version: "1.0",
  response: {
    outputSpeech: { type: "PlainText", text },
    shouldEndSession: !open,
  },
});
export const handleVerified = async (event: Envelope) => {
  const SUPABASE_URL = env("SUPABASE_URL");
  const apiKey = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}").default ||
    env("SUPABASE_SERVICE_ROLE_KEY");
  const system = event.context.System, req = event.request;
  const identity = JSON.stringify([
    system.application.applicationId,
    system.user.userId,
  ]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(identity),
  );
  const VOICE_TOKEN = Array.from(
    new Uint8Array(digest),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
  const launch = req.type === "LaunchRequest";
  if (req.type === "SessionEndedRequest") {
    return { version: "1.0", response: {} };
  }
  const intent = req.intent, op = launch ? "Launch" : intent?.name ?? "";
  if (["AMAZON.StopIntent", "AMAZON.CancelIntent"].includes(op)) {
    return say("終了します。");
  }
  if (
    !launch && (
      !intent || req.type !== "IntentRequest" ||
      !["Out", "Buy", "Count"].includes(op)
    )
  ) {
    return say(
      "牛乳なくなった、食パン買っといて、卵あと三個、のように言ってください。",
      true,
    );
  }
  const food = launch
    ? "launch"
    : intent?.slots?.food?.value?.normalize("NFKC").trim();
  if (
    !food || food.length > 50 || /[<>\x00-\x1f]/.test(food) ||
    /^(いつもの|あれ|それ|これ)/.test(food)
  ) {
    return say("食材名を入れて、もう一度お願いします。", true);
  }
  const amount = op === "Count" ? Number(intent?.slots?.amount?.value) : null;
  if (
    op === "Count" &&
    (amount === null || !Number.isInteger(amount) || amount < 1 || amount > 999)
  ) {
    return say(
      "卵あと三個、のように言ってください。ゼロなら、なくなったと言ってください。",
      true,
    );
  }
  try {
    if (
      !VOICE_TOKEN || !apiKey ||
      !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE_URL)
    ) throw Error();
    const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/alexa_pantry", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(4500),
      headers: {
        apikey: apiKey,
        ...(apiKey.startsWith("eyJ")
          ? { Authorization: "Bearer " + apiKey }
          : {}),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        token: VOICE_TOKEN,
        rid: req.requestId,
        op,
        food,
        amount,
      }),
    });
    if (!r.ok) throw Error();
    const result = await r.json();
    if (typeof result !== "string") throw Error();
    if (launch && result === "ready") {
      return say("はい、何を記録しますか？", true);
    }
    return say(result);
  } catch {
    return say("更新結果を確認できませんでした。アプリで確認してください。");
  }
};

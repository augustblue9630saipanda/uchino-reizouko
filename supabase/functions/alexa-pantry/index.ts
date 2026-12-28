// Only this webhook uses verify_jwt=false. Never accept unsigned events.
import sdk from "npm:ask-sdk-express-adapter@2.14.0";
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
  const invalid = () => new Response(null, { status: 400 });
  try {
    const cert = request.headers.get("SignatureCertChainUrl") ?? "";
    if (
      !/^https:\/\/s3\.amazonaws\.com(:443)?\/echo\.api\/[A-Za-z0-9_-]+\.pem$/i
        .test(cert) || !request.headers.get("Signature-256")
    ) return invalid();
    const body = await request.text();
    if (body.length > 131072) return invalid();
    const event: Envelope = JSON.parse(body);
    const time = Date.parse(event.request.timestamp);
    if (
      !Number.isFinite(time) || Math.abs(Date.now() - time) > 150000 ||
      !event.request.requestId
    ) return invalid();
    if (
      !env("ALEXA_SKILL_ID") ||
      event.context.System.application.applicationId !== env("ALEXA_SKILL_ID")
    ) return invalid();
    const verifier = new sdk.SkillRequestSignatureVerifier();
    await verifier.verify(body, Object.fromEntries(request.headers));
    return Response.json(await handleVerified(event));
  } catch {
    return invalid();
  }
}
if (import.meta.main) Deno.serve(serveAlexa);
const say = (text: string, open = false) => ({
  version: "1.0",
  response: {
    outputSpeech: { type: "PlainText", text },
    shouldEndSession: !open,
  },
});
export const handleVerified = async (event: Envelope) => {
  const SKILL_ID = env("ALEXA_SKILL_ID"),
    USER_ID = env("ALEXA_USER_ID"),
    VOICE_TOKEN = env("ALEXA_VOICE_TOKEN"),
    SUPABASE_URL = env("SUPABASE_URL"),
    PUBLISHABLE_KEY = env("SUPABASE_ANON_KEY");
  const system = event.context?.System, req = event.request;
  if (
    !SKILL_ID || !USER_ID || system?.application?.applicationId !== SKILL_ID ||
    system.user?.userId !== USER_ID
  ) return say("このアカウントは連携されていません。");
  if (req.type === "SessionEndedRequest") {
    return { version: "1.0", response: {} };
  }
  const intent = req.intent, op = intent?.name ?? "";
  if (["AMAZON.StopIntent", "AMAZON.CancelIntent"].includes(op)) {
    return say("終了します。");
  }
  if (
    !intent || req.type !== "IntentRequest" ||
    !["Out", "Buy", "Count"].includes(op)
  ) {
    return say(
      "牛乳なくなった、食パン買っといて、卵あと三個、のように言ってください。",
      true,
    );
  }
  const food = intent.slots?.food?.value?.normalize("NFKC").trim();
  if (
    !food || food.length > 50 || /[<>\x00-\x1f]/.test(food) ||
    /^(いつもの|あれ|それ|これ)/.test(food)
  ) {
    return say("食材名を入れて、もう一度お願いします。", true);
  }
  const amount = op === "Count" ? Number(intent.slots?.amount?.value) : null;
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
      !VOICE_TOKEN || !PUBLISHABLE_KEY ||
      !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE_URL)
    ) throw Error();
    const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/voice_pantry", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(4500),
      headers: { apikey: PUBLISHABLE_KEY, "Content-Type": "application/json" },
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
    return say(result);
  } catch {
    return say("更新結果を確認できませんでした。アプリで確認してください。");
  }
};

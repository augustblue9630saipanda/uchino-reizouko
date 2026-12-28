const assert = {
  equal(a: unknown, b: unknown) {
    if (a !== b) throw Error("mismatch");
  },
};
import {
  handleVerified,
  serveAlexa,
} from "../supabase/functions/alexa-pantry/index.ts";
Deno.test("Reject invalid webhooks and scope verified events to one household", async () => {
  const old = globalThis.fetch;
  const values = {
    ALEXA_SKILL_ID: "skill",
    ALEXA_USER_ID: "owner",
    ALEXA_VOICE_TOKEN: "test",
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_ANON_KEY: "publishable",
  };
  const saved = Object.keys(values).map((k) => [k, Deno.env.get(k)] as const);
  try {
    for (const [k, v] of Object.entries(values)) Deno.env.set(k, v);
    const event = {
      context: {
        System: {
          application: { applicationId: "skill" },
          user: { userId: "owner" },
        },
      },
      request: {
        type: "IntentRequest",
        timestamp: new Date().toISOString(),
        requestId: "123",
        intent: { name: "Out", slots: { food: { value: "牛乳" } } },
      },
    };
    let calls = 0;
    globalThis.fetch = async (_, opts) => {
      calls++;
      const p = JSON.parse(String(opts?.body));
      assert.equal(p.food, "牛乳");
      assert.equal(p.op, "Out");
      return Response.json("OK");
    };
    const send = (headers: Record<string, string> = {}) =>
      serveAlexa(
        new Request("https://example.com", {
          method: "POST",
          body: JSON.stringify(event),
          headers,
        }),
      );
    assert.equal((await send()).status, 400);
    assert.equal(
      (await send({
        "Signature-256": "bad",
        "SignatureCertChainUrl": "https://example.com/x.pem",
      })).status,
      400,
    );
    event.request.timestamp = "2001-01-01T00:00:00Z";
    assert.equal(
      (await send({
        "Signature-256": "bad",
        "SignatureCertChainUrl": "https://s3.amazonaws.com/echo.api/test.pem",
      })).status,
      400,
    );
    event.context.System.user.userId = "other";
    await handleVerified(event);
    assert.equal(calls, 0);
    event.context.System.user.userId = "owner";
    assert.equal(
      JSON.parse(JSON.stringify(await handleVerified(event))).response
        .outputSpeech.text,
      "OK",
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = old;
    for (const [k, v] of saved) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
});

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
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "publishable",
  };
  const saved = Object.keys(values).map((k) => [k, Deno.env.get(k)] as const);
  try {
    for (const [k, v] of Object.entries(values)) Deno.env.set(k, v);
    const event = {
      context: {
        System: {
          application: { applicationId: "amzn1.ask.skill.test" },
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
    const tokens = new Set();
    globalThis.fetch = async (_, opts) => {
      calls++;
      const p = JSON.parse(String(opts?.body));
      tokens.add(p.token);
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
    const other = await handleVerified(event);
    assert.equal(calls, 1);
    event.context.System.user.userId = "owner";
    assert.equal(
      JSON.parse(JSON.stringify(await handleVerified(event))).response
        .outputSpeech.text,
      "OK",
    );
    assert.equal(calls, 2);
    assert.equal(tokens.size, 2);
  } finally {
    globalThis.fetch = old;
    for (const [k, v] of saved) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
});

import { makeVerifier } from "../supabase/functions/alexa-pantry/index.ts";
import tls from "node:tls";
Deno.test("multi-PEM reaches RSA verification but invalid signature still fails", () => {
  const verifier = makeVerifier() as unknown as {
    _validateRequestBody: (cert: string, sig: string, body: string) => void;
  };
  let error = "";
  try {
    verifier._validateRequestBody(
      tls.rootCertificates.slice(0, 2).join("\n"),
      "AAAA",
      "test",
    );
  } catch (e) {
    if (e instanceof Error) error = e.message;
  }
  assert.equal(error, "request body and signature does not match");
});
Deno.test("pagination, contextual removal, cancel, isolated yes, confirm", async () => {
  const old = globalThis.fetch;
  const keys = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
  const saved = keys.map((k) => Deno.env.get(k));
  try {
    Deno.env.set(keys[0], "https://test.supabase.co");
    Deno.env.set(keys[1], "test");
    const calls: string[] = [];
    globalThis.fetch = async (_, opts) => {
      const p = JSON.parse(String(opts?.body));
      calls.push(p.action);
      assert.equal(p.target, "Shopping");
      if (p.action === "List") {
        return Response.json({ text: "一覧", more: p.first_item === 0 });
      }
      assert.equal(p.item, "牛乳");
      if (p.action === "Prepare") {
        return Response.json({ text: "削除しますか？", proof: "one" });
      }
      assert.equal(p.proof, "one");
      return Response.json({ text: "削除しました" });
    };
    const send = async (
      name: string,
      attributes?: NonNullable<
        Parameters<typeof handleVerified>[0]["session"]
      >["attributes"],
    ) =>
      JSON.parse(JSON.stringify(
        await handleVerified({
          context: {
            System: {
              application: { applicationId: "test" },
              user: { userId: "test" },
            },
          },
          session: { new: !attributes, attributes },
          request: {
            requestId: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
            type: "IntentRequest",
            intent: { name, slots: { food: { value: "牛乳" } } },
          },
        }),
      ));
    const list = await send("ListShopping");
    const more = await send("AMAZON.YesIntent", list.sessionAttributes);
    const remove = await send("RemoveCurrent", more.sessionAttributes);
    await send("AMAZON.NoIntent", remove.sessionAttributes);
    await send("AMAZON.YesIntent");
    await send("AMAZON.YesIntent", { ...remove.sessionAttributes, until: 0 });
    assert.equal(calls.join(","), "List,List,Prepare");
    const fresh = await send("RemoveShopping");
    await send("AMAZON.YesIntent", fresh.sessionAttributes);
    assert.equal(calls.join(","), "List,List,Prepare,Prepare,Confirm");
  } finally {
    globalThis.fetch = old;
    keys.forEach((k, i) =>
      saved[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, saved[i]!)
    );
  }
});

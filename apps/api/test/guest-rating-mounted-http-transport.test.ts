import "reflect-metadata";
import { request as httpRequest, type OutgoingHttpHeaders } from "node:http";

import { Module, type INestApplication } from "@nestjs/common";
import { APP_FILTER, NestFactory } from "@nestjs/core";
import { GUEST_BROWSER_CSRF_HEADER, GUEST_BROWSER_CSRF_VALUE } from "@valet/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiExceptionFilter } from "../src/common/http/api-exception.filter";
import { ApiOperationRunner } from "../src/common/http/api-operation-runner";
import {
  MONOTONIC_CLOCK,
  OPERATION_OBSERVER,
} from "../src/common/observability/operation-observability";
import {
  AntiAbuseRateLimitError,
  AntiAbuseService,
  AntiAbuseUnavailableError,
} from "../src/modules/anti-abuse/anti-abuse.service";
import {
  GUEST_BROWSER_COOKIE,
  GuestAuthOriginPolicy,
} from "../src/modules/guest-access/guest-browser-transport";
import { GuestCredentialAuthorizer } from "../src/modules/guest-access/guest-credential-authorizer";
import { GuestRatingController } from "../src/modules/guest-access/guest-rating.controller";
import { GuestRatingService } from "../src/modules/guest-access/guest-rating.service";
import { GuestRequestAdmission } from "../src/modules/guest-access/guest-request-admission";

const visitId = "00000000-0000-4000-8000-000000000003";
const bearer = `Bearer ${"A".repeat(43)}`;
const cookie = `${GUEST_BROWSER_COOKIE}=vgb1.${"B".repeat(43)}`;
const approvedOrigin = "https://guest.vaylet.test";
const sentinel = "PRIVATE_COMMENT_SENTINEL_463";
const scopedBody = {
  rating: 4,
  expectedValetSessionId: visitId,
  comment: sentinel,
};

const admission = vi.fn(async (_request: unknown, _credential: unknown, _requestClass: unknown) => ({
  key: "synthetic-admission",
}));
const finalize = vi.fn(async () => undefined);
const submit = vi.fn(async () => ({
  rating: 4, ratedAt: "2026-11-27T10:00:00.000Z", valetSessionId: visitId,
}));
const observe = vi.fn(async () => undefined);

@Module({
  controllers: [GuestRatingController],
  providers: [
    ApiOperationRunner,
    GuestCredentialAuthorizer,
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: GuestRatingService, useValue: { submit } },
    { provide: GuestRequestAdmission, useValue: { admit: admission } },
    { provide: AntiAbuseService, useValue: { finalize } },
    {
      provide: GuestAuthOriginPolicy,
      useValue: { allows: (origin: string | undefined) => origin === approvedOrigin },
    },
    { provide: MONOTONIC_CLOCK, useValue: { now: () => 1 } },
    { provide: OPERATION_OBSERVER, useValue: { observe } },
  ],
})
class RatingTransportModule {}

interface HttpResult {
  status: number;
  headers: Headers;
  raw: string;
  body: Record<string, unknown>;
}

async function post(
  port: number,
  bytes: Buffer,
  options: {
    browser?: boolean;
    headers?: OutgoingHttpHeaders;
    rawHeaders?: string[];
  } = {},
): Promise<HttpResult> {
  const headers: OutgoingHttpHeaders = {
    "content-type": "application/json",
    "content-length": bytes.length,
    ...(options.browser ? { cookie } : { authorization: bearer }),
    ...options.headers,
  };
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: "/v1/guest/session/rating",
      headers: options.rawHeaders ? ["Host", "127.0.0.1:" + port, ...options.rawHeaders] : headers,
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          // Transport-level parser failures may have no JSON response body.
        }
        resolve({
          status: response.statusCode ?? 0,
          headers: new Headers(
            Object.entries(response.headers)
              .filter((entry): entry is [string, string] => typeof entry[1] === "string"),
          ),
          raw,
          body,
        });
      });
    });
    req.on("error", reject);
    req.end(bytes);
  });
}

const encode = (body: unknown) => Buffer.from(JSON.stringify(body), "utf8");

function expectSafe(response: HttpResult): void {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("pragma")).toBe("no-cache");
  expect(response.raw).not.toContain(sentinel);
  expect(response.raw).not.toContain("PayloadTooLargeError");
  expect(response.raw).not.toContain("SyntaxError");
  expect(JSON.stringify(observe.mock.calls)).not.toContain(sentinel);
}

describe("Issue #463 mounted Guest Rating transport and Class C admission (no DB)", () => {
  let app: INestApplication;
  let port: number;

  beforeAll(async () => {
    app = await NestFactory.create(RatingTransportModule, {
      logger: false,
      rawBody: true,
      forceCloseConnections: true,
    });
    await app.listen(0, "127.0.0.1");
    port = (app.getHttpServer().address() as { port: number }).port;
  });
  afterAll(async () => app?.close());
  beforeEach(() => {
    admission.mockReset();
    admission.mockImplementation(async () => ({ key: "synthetic-admission" }));
    submit.mockClear();
    finalize.mockClear();
    observe.mockClear();
  });

  it("uses the unchanged Class C admission for an authorized scoped POST", async () => {
    const response = await post(port, encode(scopedBody));
    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(["ratedAt", "rating", "valetSessionId"]);
    expect(admission).toHaveBeenCalledOnce();
    expect(admission.mock.calls[0]?.[2]).toBe("C");
    expect(admission.mock.calls[0]?.[1]).toEqual({
      kind: "LEGACY_BEARER",
      secret: "A".repeat(43),
    });
    expect(submit).toHaveBeenCalledOnce();
    expectSafe(response);
  });

  it("denies duplicate Authorization and bearer+browser credentials before service call", async () => {
    const attempts = [
      { rawHeaders: [
        "Authorization", bearer, "Authorization", bearer,
        "Content-Type", "application/json",
        "Content-Length", String(encode(scopedBody).length),
      ] },
      { headers: { cookie, authorization: bearer } },
    ];
    for (const options of attempts) {
      const response = await post(port, encode(scopedBody), options);
      expect(response.status).toBe(401);
      expect(response.body.code).toBe("GUEST_ACCESS_INVALID");
      expectSafe(response);
    }
    expect(submit).not.toHaveBeenCalled();
    expect(admission).toHaveBeenCalledTimes(attempts.length);
    expect(admission.mock.calls.every((call) => call[1] === undefined)).toBe(true);
    expect(finalize).toHaveBeenCalledTimes(attempts.length);
  });

  it("requires approved Origin and exact CSRF on browser-cookie mutation", async () => {
    for (const headers of [
      {},
      { origin: "https://attacker.example", [GUEST_BROWSER_CSRF_HEADER]: GUEST_BROWSER_CSRF_VALUE },
      { origin: approvedOrigin },
      { origin: approvedOrigin, [GUEST_BROWSER_CSRF_HEADER]: "wrong" },

    ]) {
      const response = await post(port, encode(scopedBody), { browser: true, headers });
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("REQUEST_INVALID");
      expectSafe(response);
    }
    const duplicateOrigin = await post(port, encode(scopedBody), { rawHeaders: [
      "Content-Type", "application/json",
      "Content-Length", String(encode(scopedBody).length),
      "Cookie", cookie, "Origin", approvedOrigin, "Origin", approvedOrigin,
      GUEST_BROWSER_CSRF_HEADER, GUEST_BROWSER_CSRF_VALUE,
    ] });
    expect(duplicateOrigin.status).toBe(400);
    expect(duplicateOrigin.body.code).toBe("REQUEST_INVALID");
    expectSafe(duplicateOrigin);
    expect(admission).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();

    const success = await post(port, encode(scopedBody), {
      browser: true,
      headers: {
        origin: approvedOrigin,
        [GUEST_BROWSER_CSRF_HEADER]: GUEST_BROWSER_CSRF_VALUE,
      },
    });
    expect(success.status).toBe(200);
    expect(admission.mock.calls[0]?.[1]).toEqual({
      kind: "BROWSER_SESSION",
      secret: "vgb1." + "B".repeat(43),
    });
    expect(admission.mock.calls[0]?.[2]).toBe("C");
    expectSafe(success);
  });

  it("retains safe Class C 429/Retry-After and 503 responses", async () => {
    admission.mockRejectedValueOnce(new AntiAbuseRateLimitError("GUEST_ACCESS_RATE_LIMITED", 17));
    const throttled = await post(port, encode(scopedBody));
    expect(throttled.status).toBe(429);
    expect(throttled.body.code).toBe("GUEST_ACCESS_RATE_LIMITED");
    expect(throttled.headers.get("retry-after")).toBe("17");
    expectSafe(throttled);

    admission.mockRejectedValueOnce(new AntiAbuseUnavailableError());
    const unavailable = await post(port, encode(scopedBody));
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.code).toBe("ANTI_ABUSE_UNAVAILABLE");
    expectSafe(unavailable);
    expect(submit).not.toHaveBeenCalled();
    expect(admission.mock.calls.every((call) => call[2] === "C")).toBe(true);
  });

  it("rejects malformed JSON without echo or admission", async () => {
    const bytes = Buffer.from(
      `{"rating":4,"expectedValetSessionId":"${visitId}","comment":"${sentinel}",`,
      "utf8",
    );
    const response = await post(port, bytes);
    expect(response.status).toBe(400);
    expect(response.body.code).toBe("REQUEST_INVALID");
    expectSafe(response);
    expect(admission).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("rejects lossy UTF-8 bytes before authorizing an otherwise valid scoped body", async () => {
    const prefix = Buffer.from(
      `{"rating":4,"expectedValetSessionId":"${visitId}","comment":"${sentinel}`,
      "utf8",
    );
    const response = await post(
      port,
      Buffer.concat([prefix, Buffer.from("c328", "hex"), Buffer.from('"}', "ascii")]),
    );
    expect(response.status).toBe(400);
    expect(response.body.code).toBe("REQUEST_INVALID");
    expectSafe(response);
    expect(admission).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("rejects unsupported scoped media types without leaking comment body", async () => {
    const response = await post(port, encode(scopedBody), {
      headers: { "content-type": "text/plain" },
    });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe("REQUEST_INVALID");
    expectSafe(response);
    expect(admission).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("rejects a request larger than the mounted JSON parser limit without echo", async () => {
    // This exceeds the Nest Express JSON parser's default 100 KiB boundary.
    const bytes = encode({ ...scopedBody, comment: sentinel + "A".repeat(105_000) });
    expect(bytes.length).toBeGreaterThan(102_400);
    const response = await post(port, bytes);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(600);
    expectSafe(response);
    expect(admission).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
});

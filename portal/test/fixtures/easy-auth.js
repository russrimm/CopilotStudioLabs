/**
 * Test helpers for the identity Container Apps built-in authentication adds to a request. The headers are faked here; the
 * platform is never contacted.
 */

export const TENANT = "11111111-2222-4333-8444-555555555555";
export const OID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const OID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/**
 * The headers the platform adds for a signed-in person.
 * @param {{oid?: string, tid?: string, upn?: string, name?: string, roles?: string[], groups?: string[], longNames?: boolean, overage?: boolean}} who
 */
export function principalHeaders(who = {}) {
  const { oid = OID_A, tid = TENANT, upn = "ada@example.test", name = "Ada Example", roles = [], groups = [], longNames = true, overage = false } = who;
  const claim = (typ, val) => ({ typ, val });
  const claims = [
    claim("aud", "api://test"),
    claim(longNames ? "http://schemas.microsoft.com/identity/claims/objectidentifier" : "oid", oid),
    claim(longNames ? "http://schemas.microsoft.com/identity/claims/tenantid" : "tid", tid),
    claim("preferred_username", upn),
    claim("name", name),
    ...roles.map((role) => claim("roles", role)),
    ...groups.map((group) => claim("groups", group)),
    ...(overage ? [claim("_claim_names", '{"groups":"src1"}')] : []),
  ];
  const principal = { auth_typ: "aad", name_typ: "name", role_typ: "roles", claims };
  return {
    "x-ms-client-principal": Buffer.from(JSON.stringify(principal), "utf8").toString("base64"),
    "x-ms-client-principal-id": oid,
    "x-ms-client-principal-name": upn,
  };
}
